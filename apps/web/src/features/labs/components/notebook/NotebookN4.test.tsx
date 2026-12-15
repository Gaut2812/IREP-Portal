// @vitest-environment jsdom
/**
 * AI Notebook step N4 (plan §5.3): the out-of-memory and crash cards, what the notebook reports to the workspace
 * (kernel id, variables version, the running cell), "Open in JupyterLab", the Datasets and Variables sections, the
 * slow-cell status bar and the RAM bar's colours.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newIdempotencyKey } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { advanceMockClock } from "../../mocks/clock";
import { ScriptedExecutor, sleep } from "../../mocks/kernel/executor";
import { setMockExecutorFactory } from "../../mocks/kernel/registry";
import { KernelClient } from "../../transport/kernel";
import { ramTone, SlowCell } from "../workspace/Workspace";
import NotebookTab, { type KernelDeath, type NotebookStatus } from "./Notebook";
import { DatasetsSection, VariablesSection } from "./NotebookSide";

vi.mock("./CellEditor", () => ({
  default: ({ value, label, onChange, onRun }: { value: string; label: string; onChange(v: string): void; onRun(k: string): void }) => (
    <textarea aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter" && e.ctrlKey) { e.preventDefault(); onRun("stay"); } }} />
  ),
  Colorized: ({ code }: { code: string }) => <pre>{code}</pre>,
}));

let sessionId = "";
const PATH = "notebooks/getting-started.ipynb";

beforeEach(async () => {
  // `mem <n>`: the kernel now uses n MB; `x = <json>`: a variable; `slow`: runs until interrupted
  setMockExecutorFactory(() => new ScriptedExecutor(async (code, emit, signal, vars): Promise<"ok" | "error"> => {
    const mem = /^mem (\d+)$/.exec(code);
    if (mem) { vars.set("_memMb", Number(mem[1])); return "ok"; }
    const set = /^(\w+) = (.+)$/.exec(code);
    if (set) { vars.set(set[1], JSON.parse(set[2])); return "ok"; }
    if (code === "slow") { await sleep(60_000, signal); return "ok"; }
    emit({ type: "stream", name: "stdout", text: "ok\n" });
    return "ok";
  }));
  const s = await labsApi.startPractice({ kind: "ai_notebook" }, newIdempotencyKey());
  advanceMockClock(3000);
  sessionId = s.sessionId;
});
afterEach(() => { cleanup(); setMockExecutorFactory(null); vi.restoreAllMocks(); });

const wrap = (qc: QueryClient, ui: ReactNode) => <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;

function open(props: { kernelDied?: KernelDeath; jupyterLab?: boolean } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const statuses: NotebookStatus[] = [];
  const onStatus = vi.fn((st: NotebookStatus) => { statuses.push(st); });
  const onMessage = vi.fn();
  const ui = (p: typeof props) => wrap(qc, <NotebookTab sessionId={sessionId} path={PATH} active practice onMessage={onMessage} onStatus={onStatus} memLimitMb={4096} {...p} />);
  const r = render(ui(props));
  return { statuses, onMessage, last: () => statuses.at(-1)!, rerender: (p: typeof props) => r.rerender(ui(p)) };
}
const cells = () => screen.getAllByTestId("nb-cell");
const kernelIdle = () => waitFor(() => expect(screen.getByTestId("notebook").dataset.kernel).toBe("idle"));
async function run(i: number, code: string) {
  fireEvent.mouseDown(cells()[i]);
  const box = await waitFor(() => within(cells()[i]).getByRole("textbox"));
  fireEvent.change(box, { target: { value: code } });
  fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
}

describe("kernel deaths", () => {
  it("shows the crash card when Python stops, the out-of-memory card once the lab says why, and restart clears it", async () => {
    const nb = open();
    await kernelIdle();
    await run(1, "mem 5000");   // 940 MB + 5000 MB > 4 GB: the mock lab kills the kernel
    const card = await screen.findByTestId("nb-kernel-died");
    expect(card.dataset.reason).toBe("crash");
    expect(card.textContent).toContain("Python stopped");
    nb.rerender({ kernelDied: { kernelId: nb.last().kernelId!, reason: "oom" } });
    await waitFor(() => expect(screen.getByTestId("nb-kernel-died").dataset.reason).toBe("oom"));
    expect(screen.getByTestId("nb-kernel-died").textContent).toContain("Your notebook ran out of memory (4 GB)");
    expect(screen.getByTestId("nb-kernel-died").textContent).toContain("dtype=float32");
    fireEvent.click(screen.getByTestId("nb-died-restart"));
    await kernelIdle();
    expect(screen.queryByTestId("nb-kernel-died")).toBeNull();
  });

  it("ignores a death report for another kernel", async () => {
    const nb = open();
    await kernelIdle();
    nb.rerender({ kernelDied: { kernelId: "kernel-other", reason: "oom" } });
    await kernelIdle();
    expect(screen.queryByTestId("nb-kernel-died")).toBeNull();
  });
});

describe("what the notebook reports to the workspace", () => {
  it("its kernel, the running cell, and a new variables version after each cell", async () => {
    const nb = open();
    await kernelIdle();
    await waitFor(() => expect(nb.last().kernelId).toMatch(/^kernel-/));
    const before = nb.last().varsVersion;
    await run(1, "slow");
    await waitFor(() => expect(nb.last().running).toMatchObject({ n: 2 }));
    nb.last().interrupt!();
    await waitFor(() => expect(nb.last().running).toBeUndefined());
    await waitFor(() => expect(nb.last().varsVersion).toBeGreaterThan(before));
  });
});

describe("Open in JupyterLab", () => {
  it("opens a tab at once, saves, then sends it to the one-time link", async () => {
    const tab = { opener: {} as unknown, location: { href: "" }, close: vi.fn() };
    const openSpy = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    open({ jupyterLab: true });
    await kernelIdle();
    fireEvent.click(screen.getByTestId("nb-open-jupyterlab"));
    expect(openSpy).toHaveBeenCalledWith("", "_blank");
    expect(tab.opener).toBeNull();
    await waitFor(() => expect(tab.location.href).toMatch(/^(blob:|https:)/));
  });

  it("is not offered where the lab has no JupyterLab", async () => {
    open({ jupyterLab: false });
    await kernelIdle();
    expect(screen.queryByTestId("nb-open-jupyterlab")).toBeNull();
  });
});

describe("side sections", () => {
  it("Datasets: read-only, with Copy path on each file", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText: write }, configurable: true });
    const onMessage = vi.fn();
    render(wrap(new QueryClient(), <DatasetsSection sessionId={sessionId} onMessage={onMessage} />));
    const section = await screen.findByTestId("nb-datasets");
    await waitFor(() => expect(section.textContent).toContain("sms-spam"));
    expect(section.textContent).toContain("Read-only");
    fireEvent.click(screen.getByRole("button", { name: "Copy the path of train.csv" }));
    await waitFor(() => expect(onMessage).toHaveBeenCalledWith("Path copied: /datasets/sms-spam/train.csv"));
    expect(write).toHaveBeenCalledWith("/datasets/sms-spam/train.csv");
  });

  it("Variables: asks the kernel after a cell ends, keeps the list while one runs", async () => {
    const grant = await labsApi.openKernel(sessionId, { notebookPath: PATH });
    const client = new KernelClient({ grant, regrant: () => labsApi.openKernel(sessionId, { kernelId: grant.kernelId }), interrupt: async () => {}, restart: async () => {} });
    await client.connect();
    const qc = new QueryClient();
    const view = (st: Partial<NotebookStatus>) => wrap(qc, <VariablesSection sessionId={sessionId} nb={{ kernel: "idle", dirty: false, varsVersion: 0, kernelId: grant.kernelId, ...st }} />);
    const r = render(view({}));
    await waitFor(() => expect(screen.getByTestId("nb-variables").textContent).toContain("Run a cell to see its variables here."));
    await client.execute('df = {"rows": 8}').done;
    r.rerender(view({ varsVersion: 1 }));
    await waitFor(() => expect(screen.getAllByTestId("nb-variable").map((x) => x.getAttribute("aria-label"))).toEqual(["df: Object"]));
    r.rerender(view({ varsVersion: 1, kernel: "busy", running: { n: 3, since: Date.now() } }));
    expect(screen.getAllByTestId("nb-variable")).toHaveLength(1);
    expect(screen.getByTestId("nb-variables").textContent).toContain("Updates when the cell ends.");
    client.close();
  });
});

describe("status bar and resources", () => {
  it("a cell running over a minute turns the status bar amber, with Interrupt", () => {
    const onInterrupt = vi.fn();
    const r = render(<SlowCell running={{ n: 7, since: Date.now() - 5000 }} onInterrupt={onInterrupt} />);
    expect(screen.queryByTestId("nb-slow-cell")).toBeNull();
    r.rerender(<SlowCell running={{ n: 7, since: Date.now() - 72_000 }} onInterrupt={onInterrupt} />);
    expect(screen.getByTestId("nb-slow-cell").textContent).toMatch(/Still running cell 7 \(1 min 1\d s\)/);   // useNow ticks once a second
    fireEvent.click(screen.getByTestId("nb-slow-interrupt"));
    expect(onInterrupt).toHaveBeenCalled();
  });

  it("the RAM bar is amber from 80 % and red from 95 %", () => {
    expect(ramTone(3000, 4096)).toBe("ok");
    expect(ramTone(3277, 4096)).toBe("high");
    expect(ramTone(3892, 4096)).toBe("full");
    expect(ramTone(0, 0)).toBe("ok");
  });
});
