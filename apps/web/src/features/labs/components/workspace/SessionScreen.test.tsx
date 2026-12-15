// @vitest-environment jsdom
/** The session route: S2 launch progress, then S3 workspace, then the S4 end card (mocks). */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newIdempotencyKey } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import type { LabKind } from "../../api/schemas";
import { advanceMockClock } from "../../mocks/clock";
import { type PresetId, setPreset } from "../../mocks/presets";
import SessionScreen, { homeSize, TimeUpCard } from "./SessionScreen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./LabTerminal", () => ({ default: ({ terminalId }: { terminalId: string }) => <div data-testid={`terminal-${terminalId}`} /> }));
vi.mock("./FileEditor", () => ({ default: ({ path }: { path: string }) => <div data-testid={`editor-${path}`} /> }));

async function launch(kind: LabKind = "linux", preset: PresetId = "happy") {
  setPreset(preset);
  const s = await labsApi.startPractice({ kind, stopActive: false }, newIdempotencyKey());
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><SessionScreen sessionId={s.sessionId} /></QueryClientProvider>);
  return s;
}

afterEach(() => cleanup());

describe("Lab session screen", () => {
  it("shows the five launch steps, then the workspace once the lab runs", async () => {
    await launch();
    const progress = await screen.findByTestId("launch-progress");
    expect(progress.textContent).toContain("Starting Linux Sandbox");
    expect(screen.getAllByTestId(/^launch-step-/)).toHaveLength(5);
    expect((await screen.findByTestId("launch-spec")).textContent).toContain("Ubuntu 24.04");
    advanceMockClock(3000);
    const ws = await screen.findByTestId("lab-workspace", {}, { timeout: 3000 });
    expect(ws.textContent).toContain("Practice · anytime, no tasks");
    expect(screen.getByTestId("lab-time").textContent).toMatch(/Stops at .* · 1 h 59 min left · idle stop after 20 min/);
    expect(screen.getByTestId("lab-resources").textContent).toMatch(/^CPU \d+%\s*RAM \d+ \/ 512 MB\s*Disk [\d.]+ \/ 2 GB$/);
    expect(await screen.findByTestId("terminal-term-1")).toBeTruthy();
    // the home folder, folders first, then the files
    expect(await screen.findByTestId("file-notes.md")).toBeTruthy();
    fireEvent.click(screen.getByTestId("file-notes.md"));
    expect(await screen.findByTestId("editor-notes.md")).toBeTruthy();
  });

  it("mounts datasets and starts a kernel for AI Notebook (plan §5.2)", async () => {
    await launch("ai_notebook");
    expect((await screen.findByTestId("launch-progress")).textContent).toContain("Starting AI Notebook");
    await waitFor(() => expect(screen.getByTestId("launch-step-4").textContent).toContain("read-only"));
    const steps = screen.getAllByTestId(/^launch-step-/).map((el) => el.textContent);
    expect(steps).toHaveLength(7);
    expect(steps[4]).toContain("Mounting datasets");
    expect(steps[4]).toContain("sms-spam · 0.5 MB, read-only");
    expect(steps[5]).toContain("Starting Python kernel");
    expect(steps[5]).toContain("Python 3.12 · scikit-learn 1.6");
    const spec = (await screen.findByTestId("launch-spec")).textContent;
    expect(spec).toContain("2 vCPU · 4 GB");
    expect(spec).toContain("sms-spam, read-only in /datasets");
    expect(spec).toContain("notebook's variables");
  });

  it("starts the lab's cloud for Cloud Lab (plan §5.2)", async () => {
    await launch("cloud");
    await waitFor(() => expect(screen.getByTestId("launch-step-4").textContent).toContain("ap-south-1"));
    const steps = screen.getAllByTestId(/^launch-step-/).map((el) => el.textContent);
    expect(steps).toHaveLength(6);
    expect(steps[4]).toContain("Starting your cloud");
    expect(steps[4]).toContain("ap-south-1 · S3, IAM, Lambda, DynamoDB");
    expect((await screen.findByTestId("launch-spec")).textContent).toContain("Cloud resources live only while the lab runs");
  });

  it("adds the YAML, Cluster and Logs tabs for Docker & Kubernetes", async () => {
    await launch("docker_k8s");
    advanceMockClock(3000);
    await screen.findByTestId("lab-workspace", {}, { timeout: 3000 });
    for (const t of ["yaml", "cluster", "logs"]) expect(screen.getByTestId(`tab-tool:${t}`)).toBeTruthy();
  });

  it("stops after confirming and shows the end card", async () => {
    await launch();
    advanceMockClock(3000);
    await screen.findByTestId("lab-workspace", {}, { timeout: 3000 });
    fireEvent.click(screen.getByTestId("lab-stop"));
    fireEvent.click(within(await screen.findByTestId("stop-dialog")).getByTestId("stop-confirm"));
    const ended = await screen.findByTestId("lab-ended");
    expect(ended.textContent).toContain("Your lab has stopped");
    expect(ended.textContent).toMatch(/You stopped it at .+ after .+\. Your home folder \((under 1 MB|\d+(\.\d)? (MB|GB))\) is saved for next time\./);
    expect(ended.dataset.reason).toBe("user_stop");
  });

  it("explains a failed start", async () => {
    await launch("linux", "spawn-fail");
    advanceMockClock(3500);
    const ended = await screen.findByTestId("lab-ended", {}, { timeout: 3000 });
    expect(ended.textContent).toContain("Your lab did not start");
  });

  it("shows the queue strip while queued", async () => {
    await launch("linux", "queue");
    advanceMockClock(600);
    expect((await screen.findByTestId("queue-strip", {}, { timeout: 3000 })).textContent).toMatch(/You are #3 in the queue/);
  });
});

describe("homeSize", () => {
  it("shows MB below 100 MB and GB with one decimal above", () => {
    expect(homeSize(0.3)).toBe("under 1 MB");
    expect(homeSize(12.4)).toBe("12 MB");
    expect(homeSize(410)).toBe("0.4 GB");
    expect(homeSize(2048)).toBe("2 GB");
  });
});

describe("TimeUpCard", () => {
  it("says the work was submitted, with the auto-graded score and a link to the result", () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <TimeUpCard assessmentId="asm-deploy-web" result={{ submissionId: "sub-1", submittedAt: "2026-12-13T10:25:00Z", auto: true, score: 20, totalPoints: 50, tasks: [] }} />
      </QueryClientProvider>,
    );
    const card = screen.getByTestId("time-up");
    expect(card.textContent).toContain("Time is up. Your work was submitted.");
    expect(card.textContent).toMatch(/Graded on the lab as it was at .+: 20 of 50\./);
    expect(screen.getByTestId("see-result").getAttribute("href")).toBe("/student/labs/assessments/asm-deploy-web/result");
  });
});
