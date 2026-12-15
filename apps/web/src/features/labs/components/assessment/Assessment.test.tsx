// @vitest-environment jsdom
/** S5 intro, S6 assessment workspace, S7 result, and the practice idle dialog, against the mocks. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newIdempotencyKey } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { advanceMockClock } from "../../mocks/clock";
import { IDLE_WARNING_AFTER_MS } from "../../mocks/events";
import { setPreset } from "../../mocks/presets";
import SessionScreen from "../workspace/SessionScreen";
import AssessmentIntro from "./AssessmentIntro";
import AssessmentResult from "./AssessmentResult";

const push = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace }) }));
vi.mock("../workspace/LabTerminal", () => ({ default: ({ terminalId }: { terminalId: string }) => <div data-testid={`terminal-${terminalId}`} /> }));
vi.mock("../workspace/FileEditor", () => ({ default: ({ path }: { path: string }) => <div data-testid={`editor-${path}`} /> }));

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => { push.mockReset(); replace.mockReset(); });
afterEach(() => cleanup());

describe("S5 assessment intro", () => {
  it("shows the brief, the tasks with points and the rules, then starts", async () => {
    wrap(<AssessmentIntro assessmentId="asm-deploy-web" />);
    const intro = await screen.findByTestId("assessment-intro");
    expect(intro.textContent).toContain("Deploy");
    expect(within(screen.getByTestId("intro-tasks")).getAllByRole("listitem")).toHaveLength(4);
    const rules = screen.getByTestId("intro-rules").textContent!;
    expect(rules).toContain("60 minutes");
    expect(rules).toContain("3 times");
    expect(rules).toContain("File upload and download are off");
    fireEvent.click(screen.getByTestId("intro-start"));
    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringMatching(/^\/student\/labs\/sessions\//)));
  });

  it("links a graded assessment to its result", async () => {
    wrap(<AssessmentIntro assessmentId="asm-shell-basics" />);
    expect((await screen.findByRole("link", { name: "View result" })).getAttribute("href")).toBe("/student/labs/assessments/asm-shell-basics/result");
  });
});

describe("S6 assessment workspace", () => {
  async function openWorkspace() {
    const s = await labsApi.startAssessment("asm-deploy-web", newIdempotencyKey());
    advanceMockClock(3000);
    wrap(<SessionScreen sessionId={s.sessionId} />);
    return screen.findByTestId("assessment-workspace", {}, { timeout: 3000 });
  }

  it("shows the timer, the tasks, a read-only Files tab and no upload", async () => {
    await openWorkspace();
    expect(screen.getByTestId("assessment-timer").textContent).toMatch(/\d+:\d{2} left/);
    const tasks = await screen.findAllByTestId(/^task-t/);
    expect(tasks).toHaveLength(4);
    expect(tasks.every((t) => t.dataset.status === "not_checked")).toBe(true);
    expect(screen.getByTestId("checks-left").textContent).toBe("Checks left: 3 of 3");
    for (const t of ["files", "yaml", "cluster", "logs"]) expect(screen.getByTestId(`tab-tool:${t}`)).toBeTruthy();
    fireEvent.click(screen.getByTestId("tab-tool:files"));
    const panel = await screen.findAllByTestId("file-panel");
    expect(within(panel[0]).queryByTestId("upload")).toBeNull();
    expect(within(panel[0]).queryByTestId("download-all")).toBeNull();
  });

  it("checks the work, then submits and goes to the result", async () => {
    await openWorkspace();
    await screen.findAllByTestId(/^task-t/);
    fireEvent.click(screen.getByTestId("check-work"));
    await waitFor(() => expect(screen.getAllByTestId(/^task-t/).every((t) => t.dataset.status !== "not_checked")).toBe(true));
    expect(screen.getByTestId("checks-left").textContent).toBe("Checks left: 2 of 3");
    expect(screen.getAllByTestId(/^task-t/).some((t) => t.dataset.status === "fail")).toBe(true);

    fireEvent.click(screen.getByTestId("submit-open"));
    const dialog = await screen.findByTestId("submit-dialog");
    expect(within(dialog).getByTestId("submit-unfinished").textContent).toMatch(/^Tasks? [\d, and]+ did not pass your last check\. $/);
    expect(dialog.textContent).toContain("After you submit, the lab stops and you can't change your work.");
    fireEvent.click(within(dialog).getByTestId("submit-confirm"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/student/labs/assessments/asm-deploy-web/result"));
  });
});

describe("S7 result", () => {
  it("shows the score, the line and one row per task", async () => {
    const s = await labsApi.startAssessment("asm-deploy-web", newIdempotencyKey());
    advanceMockClock(3000);
    await labsApi.session(s.sessionId);
    await labsApi.submit("asm-deploy-web");
    wrap(<AssessmentResult assessmentId="asm-deploy-web" />);
    await screen.findByTestId("assessment-result");
    expect(screen.getByTestId("result-line").textContent).toMatch(/^Submitted by you at .* · \d+ of 60 min used · \d of 4 tasks passed$/);
    expect(screen.getAllByTestId(/^result-task-/)).toHaveLength(4);
  });

  it("shows the score of a graded result", async () => {
    wrap(<AssessmentResult assessmentId="asm-shell-basics" />);
    expect((await screen.findByTestId("result-score")).textContent).toBe("42");
  });
});

describe("S4 idle warning", () => {
  it("asks Still there? and I'm here keeps the lab", async () => {
    setPreset("idle-warning");
    const s = await labsApi.startPractice({ kind: "linux", stopActive: false }, newIdempotencyKey());
    advanceMockClock(2500 + IDLE_WARNING_AFTER_MS);
    wrap(<SessionScreen sessionId={s.sessionId} />);
    const dialog = await screen.findByTestId("idle-dialog", {}, { timeout: 3000 });
    expect(dialog.textContent).toContain("Still there?");
    expect(within(dialog).getByTestId("idle-countdown").textContent).toMatch(/^[45]:\d{2}$/);
    fireEvent.click(within(dialog).getByTestId("idle-here"));
    await waitFor(() => expect(screen.queryByTestId("idle-dialog")).toBeNull());
    expect((await labsApi.session(s.sessionId)).state).toBe("running");
  });
});
