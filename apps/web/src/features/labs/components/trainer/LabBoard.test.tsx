// @vitest-environment jsdom
/** Screen 50 Lab board (T1–T5) against the mocks. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { labsApi } from "../../api/endpoints";
import type { AssessmentDef, CheckTemplate } from "../../api/schemas";
import { checkTemplates } from "../../mocks/fixtures";
import AssessmentsTab from "./AssessmentsTab";
import { blankDef, fromLocalInput, toLocalInput, validateDef } from "./Builder";
import { Board } from "./LabBoard";
import LiveTab from "./LiveTab";
import { decisionBody } from "./RequestsTab";
import RequestsTab from "./RequestsTab";
import ResultsView, { resultsCsv, resultTiles } from "./ResultsView";

const replace = vi.fn();
let search = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  usePathname: () => "/trainer/labs",
  useSearchParams: () => search,
}));
vi.mock("@/components/labs/LegacyLabBoard", () => ({ OtherLabSessions: () => null, ExerciseProgress: () => null }));
vi.mock("../workspace/LabTerminal", () => ({ default: ({ terminalId }: { terminalId: string }) => <div data-testid={`terminal-${terminalId}`} /> }));
vi.mock("./SpectateTerminal", () => ({ default: () => <div data-testid="spectate-terminal" /> }));
vi.mock("./UsageTab", () => ({ default: () => <div data-testid="usage-tab" /> }));

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const BATCH = { batchId: "batch-aids-5", name: "AI & DS · Sem 5 Batch" };
const TEMPLATES = checkTemplates() as CheckTemplate[];

beforeEach(() => { replace.mockReset(); search = new URLSearchParams(); });
afterEach(() => cleanup());

describe("board shell", () => {
  it("shows four tabs with the open request count and switches by URL", async () => {
    wrap(<Board />);
    expect(screen.getAllByRole("tab")).toHaveLength(4);
    expect((await screen.findByTestId("requests-count")).textContent).toBe("3");
    fireEvent.click(screen.getByTestId("board-tab-usage"));
    expect(replace).toHaveBeenCalledWith("/trainer/labs?tab=usage", { scroll: false });
  });
});

describe("T1 live sessions", () => {
  it("lists live rows with filter counts", async () => {
    wrap(<LiveTab batch={BATCH} onResults={vi.fn()} say={vi.fn()} />);
    await waitFor(() => expect(screen.getAllByRole("row").length).toBeGreaterThan(2));
    expect(screen.getByText(/^All · \d+$/)).toBeTruthy();
    expect(screen.getAllByText("Ask to view").length).toBeGreaterThan(0);
  });
});

describe("T2 builder", () => {
  const good = (): AssessmentDef => ({
    ...blankDef("batch-aids-5", Date.parse("2026-12-13T04:30:00Z")),
    title: "Nginx",
    tasks: [{ ordinal: 1, textMd: "Run nginx", points: 10, check: { type: "service_running", params: { service: "nginx" } }, failMessage: "nginx is not running" }],
  });

  it("round-trips IST datetime-local values", () => {
    expect(toLocalInput("2026-12-14T04:30:00.000Z")).toBe("2026-12-14T10:00");
    expect(fromLocalInput("2026-12-14T10:00")).toBe("2026-12-14T04:30:00.000Z");
  });

  it("validates title, tasks, window, time limit, params and fail message", () => {
    expect(validateDef(good(), TEMPLATES)).toBeNull();
    expect(validateDef({ ...good(), title: " " }, TEMPLATES)).toBe("Give it a title.");
    expect(validateDef({ ...good(), tasks: [] }, TEMPLATES)).toBe("Add at least one task.");
    expect(validateDef({ ...good(), closesAt: good().opensAt }, TEMPLATES)).toBe("It must close after it opens.");
    expect(validateDef({ ...good(), timeLimitMin: 999 }, TEMPLATES)).toBe("The time limit must fit inside the window.");
    const t = good().tasks[0];
    expect(validateDef({ ...good(), tasks: [{ ...t, check: { type: "service_running", params: {} } }] }, TEMPLATES)).toBe("Task 1: fill in Service.");
    expect(validateDef({ ...good(), tasks: [{ ...t, check: { type: "user_exists", params: { user: "ravi" } } }] }, TEMPLATES)).toBeNull();
    expect(validateDef({ ...good(), tasks: [{ ...t, failMessage: "" }] }, TEMPLATES)).toBe("Task 1: write the message shown when it fails.");
  });

  it("lists assessments, then saves a new draft and publishes it with the untested warning", async () => {
    const onEdit = vi.fn();
    const { rerender } = wrap(<AssessmentsTab batch={BATCH} edit={null} onEdit={onEdit} onResults={vi.fn()} say={vi.fn()} />);
    expect(await screen.findByTestId("assessment-row-asm-deploy-web")).toBeTruthy();
    expect(within(screen.getByTestId("assessment-row-asm-users-groups")).getByTestId("edit-assessment")).toBeTruthy();
    rerender(<QueryClientProvider client={new QueryClient()}><AssessmentsTab batch={BATCH} edit="new" onEdit={onEdit} onResults={vi.fn()} say={vi.fn()} /></QueryClientProvider>);
    fireEvent.click(await screen.findByTestId("publish"));
    expect((await screen.findByTestId("builder-error")).textContent).toBe("Give it a title.");
    fireEvent.change(screen.getByTestId("f-title"), { target: { value: "Nginx check" } });
    fireEvent.click(screen.getByTestId("add-task"));
    await screen.findByTestId("task-check");
    fireEvent.change(screen.getByTestId("task-text"), { target: { value: "Create the config" } });
    fireEvent.change(screen.getByTestId("param-path"), { target: { value: "/etc/nginx/nginx.conf" } });
    fireEvent.change(screen.getByTestId("task-fail"), { target: { value: "The config file is missing" } });
    fireEvent.click(screen.getByTestId("publish"));
    expect(await screen.findByTestId("publish-untested")).toBeTruthy();
    expect(onEdit).toHaveBeenCalledWith(expect.stringMatching(/.+/));
    fireEvent.click(screen.getByTestId("publish-confirm"));
    await waitFor(() => expect(onEdit).toHaveBeenLastCalledWith(null));
    const list = await labsApi.trainerAssessments();
    expect(list.find((a) => a.title === "Nginx check")?.status).toMatch(/open|scheduled/);
  });
});

describe("T3 results", () => {
  it("shows tiles, pass rates and saves feedback only with a reason for a score change", async () => {
    const res = await labsApi.results("asm-deploy-web");
    const tiles = resultTiles(res);
    expect(tiles.total).toBe(res.byStudent.length);
    const summary = (await labsApi.trainerAssessments()).find((a) => a.assessmentId === "asm-deploy-web")!;
    const csv = resultsCsv(summary, res).split("\n");
    expect(csv[0]).toMatch(/^Student,State,Score/);
    expect(csv).toHaveLength(res.byStudent.length + 1);

    const say = vi.fn();
    wrap(<ResultsView batch={BATCH} assessmentId="asm-deploy-web" student={null} onBack={vi.fn()} say={say} />);
    expect(await screen.findByTestId("results-view")).toBeTruthy();
    expect(within(screen.getByTestId("pass-rates")).getAllByRole("listitem")).toHaveLength(4);
    fireEvent.click(screen.getAllByTestId("feedback")[0]);
    const score = screen.getByTestId("feedback-score") as HTMLInputElement;
    fireEvent.change(score, { target: { value: String(Number(score.value) - 1) } });
    fireEvent.click(screen.getByTestId("save-feedback"));
    expect(screen.getByTestId("feedback-error").textContent).toBe("A reason is needed when the score changes.");
    fireEvent.change(screen.getByTestId("feedback-reason"), { target: { value: "Task 2 was checked on the wrong port" } });
    fireEvent.click(screen.getByTestId("save-feedback"));
    await waitFor(() => expect(say).toHaveBeenCalledWith(expect.stringMatching(/^Feedback saved for /)));
  });
});

describe("T4 access requests", () => {
  it("builds the approve body per type", () => {
    const now = Date.parse("2026-12-13T04:30:00Z");
    const base = { requestId: "r", studentId: "s", name: "N", status: "pending" as const, createdAt: "2026-12-13T04:00:00Z" };
    expect(decisionBody({ ...base, type: "extra_time" }, { until: "today", extraMin: 60 }, now)).toEqual({ decision: "approve", extraMin: 60 });
    expect(decisionBody({ ...base, type: "multi_node" }, { until: "today", extraMin: 60 }, now)).toEqual({ decision: "approve", expiresAt: "2026-12-13T18:29:00.000Z" });
  });

  it("approves one, denies one with a note, and bulk-approves the selection", async () => {
    const say = vi.fn();
    wrap(<RequestsTab say={say} />);
    const rahul = await screen.findByTestId("request-req-rahul");
    expect(screen.getByTestId("decided-line").textContent).toBe("Decided this week: 7 approved · 1 denied");
    fireEvent.click(within(rahul).getByTestId("approve"));
    await waitFor(() => expect(say).toHaveBeenCalledWith("Approved for Rahul P."));
    fireEvent.click(within(screen.getByTestId("request-req-karthik")).getByTestId("deny"));
    fireEvent.change(screen.getByTestId("deny-note"), { target: { value: "Next Saturday instead." } });
    fireEvent.click(screen.getByTestId("deny-confirm"));
    await waitFor(() => expect(say).toHaveBeenCalledWith("Denied for Karthik V."));
    const sneha = await screen.findByTestId("request-req-sneha");
    fireEvent.click(within(sneha).getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("approve-selected"));
    await waitFor(() => expect(say).toHaveBeenCalledWith("Approved for Sneha T."));
    const all = await labsApi.labRequests();
    expect(all.find((r) => r.requestId === "req-karthik")).toMatchObject({ status: "denied", note: "Next Saturday instead." });
    expect(all.find((r) => r.requestId === "req-sneha")).toMatchObject({ status: "approved", extraMin: 120 });
  });
});
