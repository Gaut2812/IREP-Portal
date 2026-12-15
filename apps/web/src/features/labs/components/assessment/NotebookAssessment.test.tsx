// @vitest-environment jsdom
/**
 * AI Notebook assessment UI, step N5 (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §5.4, §5.7): the first-time
 * banner, saving before "Check my work", the check's messages with code, and the metric on the result rows.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { labsApi } from "../../api/endpoints";
import { labsKeys } from "../../api/queries";
import type { AssessmentForStudent, SubmissionResult } from "../../api/schemas";
import { setPreset } from "../../mocks/presets";
import AssessmentResult from "./AssessmentResult";
import TaskPanel from "./TaskPanel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); setPreset("happy"); });

async function spamAssessment(): Promise<AssessmentForStudent> {
  setPreset("notebook-assessment-38min");
  return labsApi.assessment("asm-spam-filter");
}

describe("S6 for AI Notebook", () => {
  it("explains fresh-kernel checks once, until the student closes the banner", async () => {
    const a = await spamAssessment();
    wrap(<TaskPanel a={a} onMessage={() => {}} />);
    const banner = screen.getByTestId("nb-check-banner");
    expect(banner.textContent).toContain("Checks run your saved notebook from top to bottom in a fresh kernel.");
    expect(screen.getByTestId("checks-left").textContent).toBe("Checks left: 2 of 3");
    expect(screen.getByTestId("task-panel").textContent).toContain("your saved notebook is graded");
    fireEvent.click(within(banner).getByRole("button", { name: "Got it" }));
    expect(screen.queryByTestId("nb-check-banner")).toBeNull();
    cleanup();
    wrap(<TaskPanel a={a} onMessage={() => {}} />);
    expect(screen.queryByTestId("nb-check-banner")).toBeNull();
  });

  it("saves the notebook before the check, says it is running the notebook, and shows the message with code", async () => {
    const a = await spamAssessment();
    const order: string[] = [];
    let release!: () => void;
    const saved = new Promise<void>((r) => { release = r; });
    vi.spyOn(labsApi, "selfCheck").mockImplementation(async () => {
      order.push("check");
      return { selfChecksUsed: 2, tasks: [
        { taskId: "t1", status: "fail", points: 0, message: "`df` is not defined when the notebook runs from the top. Did you delete a cell?" },
        { taskId: "t2", status: "pass", points: 10 }, { taskId: "t3", status: "pass", points: 10 },
        { taskId: "t4", status: "fail", points: 14, message: "F1 0.87: needs 0.90", metric: { name: "F1", value: 0.87, target: 0.9 } },
      ] };
    });
    const qc = new QueryClient();
    qc.setQueryData(labsKeys.assessment(a.assessmentId), a);
    render(<QueryClientProvider client={qc}>
      <TaskPanel a={a} onMessage={() => {}} beforeCheck={async () => { order.push("save"); await saved; }} />
    </QueryClientProvider>);
    fireEvent.click(screen.getByTestId("check-work"));
    await waitFor(() => expect(screen.getByTestId("check-work").textContent).toBe("Running your notebook…"));
    expect(order).toEqual(["save"]);
    release();
    await waitFor(() => expect(order).toEqual(["save", "check"]));
  });

  it("renders a check message's code as code", async () => {
    const a = { ...(await spamAssessment()), lastCheck: [{ taskId: "t1", status: "fail" as const, points: 0, message: "`df` is not defined when the notebook runs from the top. Did you delete a cell?" }] };
    wrap(<TaskPanel a={a} onMessage={() => {}} />);
    const msg = within(screen.getByTestId("task-t1")).getByTestId("task-message");
    expect(msg.textContent).toBe("Not yet: df is not defined when the notebook runs from the top. Did you delete a cell?");
    expect(msg.querySelector("code")?.textContent).toBe("df");
  });
});

describe("S7 for AI Notebook", () => {
  it("shows the metric on its row: F1 0.87 · 14 / 20", async () => {
    setPreset("notebook-assessment");
    const result: SubmissionResult = {
      submissionId: "sub-1", submittedAt: new Date().toISOString(), auto: false, score: 44, totalPoints: 50, minutesUsed: 41, timeLimitMin: 60,
      tasks: [
        { taskId: "t1", status: "pass", points: 10 }, { taskId: "t2", status: "pass", points: 10 }, { taskId: "t3", status: "pass", points: 10 },
        { taskId: "t4", status: "fail", points: 14, message: "F1 0.87: needs 0.90", metric: { name: "F1", value: 0.87, target: 0.9 } },
      ],
    };
    vi.spyOn(labsApi, "myResult").mockResolvedValue(result);
    wrap(<AssessmentResult assessmentId="asm-spam-filter" />);
    const row = await screen.findByTestId("result-task-t4");
    expect(within(row).getByTestId("result-points").textContent).toBe("F1 0.87 · 14 / 20");
    expect(row.textContent).toContain("F1 0.87: needs 0.90");
    expect(within(screen.getByTestId("result-task-t1")).getByTestId("result-points").textContent).toBe("10 / 10");
  });
});
