// @vitest-environment jsdom
/**
 * The AI Notebook editor on the mock layer (plan step N3): the starter notebook opens, cells run through the
 * Jupyter client and the mock kernel, outputs follow D6, Jupyter's command keys edit the notebook, and autosave
 * writes a valid `.ipynb` with `ifMatch` (a file changed elsewhere asks before overwriting).
 * Monaco cannot run in jsdom: the cell editor is a textarea here; the real editor is covered by Playwright.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newIdempotencyKey } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { advanceMockClock } from "../../mocks/clock";
import { type ExecEvent, ScriptedExecutor, sleep } from "../../mocks/kernel/executor";
import { setMockExecutorFactory } from "../../mocks/kernel/registry";
import { parseNotebook } from "../../notebook/nbformat";
import NotebookTab from "./Notebook";

vi.mock("./CellEditor", () => ({
  // `data-latest`: text the editor has that React has not heard about yet (fast typing), sent with the run
  default: ({ value, label, onChange, onRun, onEscape }: { value: string; label: string; onChange(v: string): void; onRun(k: string, source: string): void; onEscape(): void }) => (
    <textarea aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        const now = e.currentTarget.dataset.latest ?? value;
        if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); onRun("next", now); }
        else if (e.key === "Enter" && e.ctrlKey) { e.preventDefault(); onRun("stay", now); }
        else if (e.key === "Escape") onEscape();
      }} />
  ),
  Colorized: ({ code }: { code: string }) => <pre>{code}</pre>,
}));

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** What the starter notebook's cells (and a few test cells) print, as the real kernel would. */
async function cellScript(code: string, emit: (e: ExecEvent) => void, signal: AbortSignal, vars: Map<string, unknown>): Promise<"ok" | "error"> {
  if (code.includes("read_csv")) { vars.set("df", 1); emit({ type: "result", data: { "text/plain": "(8, 2)" } }); }
  else if (code.includes("value_counts")) emit({ type: "display", data: { "image/png": PNG, "text/plain": "<Figure size 640x480 with 1 Axes>" } });
  else if (code.includes("model.fit")) emit({ type: "result", data: { "text/plain": "Pipeline(steps=[('tfidfvectorizer', TfidfVectorizer()), ('multinomialnb', MultinomialNB())])" } });
  else if (code.startsWith("slow")) await sleep(10_000, signal);
  else if (code.startsWith("boom")) { emit({ type: "error", ename: "NameError", evalue: "name 'dff' is not defined", traceback: ["\x1b[0;31mNameError\x1b[0m: name 'dff' is not defined"] }); return "error"; }
  else if (code.startsWith("html")) emit({ type: "display", data: { "text/html": `<table><tr><td>spam</td></tr></table><script>window.pwned=1</script><img src=x onerror="window.pwned=1">`, "text/plain": "df" } });
  else if (code.startsWith("js")) emit({ type: "display", data: { "application/javascript": "window.pwned=1", "text/plain": "<Javascript>" } });
  else if (code.startsWith("has df")) emit({ type: "result", data: { "text/plain": String(vars.has("df")) } });
  else if (code.trim()) emit({ type: "stream", name: "stdout", text: `${code}\n` });
  return "ok";
}

let sessionId = "";
const PATH = "notebooks/getting-started.ipynb";

beforeEach(async () => {
  setMockExecutorFactory(() => new ScriptedExecutor(cellScript));
  const s = await labsApi.startPractice({ kind: "ai_notebook" }, newIdempotencyKey());
  advanceMockClock(3000);
  sessionId = s.sessionId;
});
afterEach(() => { cleanup(); setMockExecutorFactory(null); });

function open() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onMessage = vi.fn();
  render(<QueryClientProvider client={qc}><NotebookTab sessionId={sessionId} path={PATH} active practice onMessage={onMessage} /></QueryClientProvider>);
  return { onMessage };
}
const cells = () => screen.getAllByTestId("nb-cell");
const cellsArea = () => screen.getByTestId("nb-cells");
const kernelIdle = () => waitFor(() => expect(screen.getByTestId("notebook").dataset.kernel).toBe("idle"));
const saved = async () => parseNotebook(await labsApi.readFile(sessionId, PATH));
const key = (k: string, o: Record<string, boolean> = {}) => fireEvent.keyDown(cellsArea(), { key: k, ...o });
/** Selects cell `i` (0-based) and types `value` into its editor. */
async function type(i: number, value: string) {
  fireEvent.mouseDown(cells()[i]);
  const box = await waitFor(() => within(cells()[i]).getByRole("textbox"));
  fireEvent.change(box, { target: { value } });
}

describe("AI Notebook editor", () => {
  it("opens the starter notebook: rendered text cell, code cells, kernel ready", async () => {
    open();
    await waitFor(() => expect(cells()).toHaveLength(4));
    expect(screen.getByRole("heading", { name: "Getting started: SMS spam" })).toBeTruthy();
    expect(cells().map((c) => c.dataset.cellType)).toEqual(["markdown", "code", "code", "code"]);
    await kernelIdle();
    expect(screen.getByTestId("nb-kernel-state").textContent).toContain("Python ready");
    expect(screen.getByTestId("nb-save-state").textContent).toBe("All changes saved");
  });

  it("Run all runs the cells in order, shows their outputs and saves them in the .ipynb", async () => {
    open();
    await kernelIdle();
    fireEvent.click(screen.getByTestId("nb-run-all"));
    await waitFor(() => expect(cells().map((c) => c.dataset.status)).toEqual(["idle", "ok", "ok", "ok"]));
    expect(within(cells()[1]).getByTestId("nb-count").textContent).toBe("[1]");
    expect(within(cells()[3]).getByTestId("nb-count").textContent).toBe("[3]");
    expect(within(cells()[1]).getByText("(8, 2)")).toBeTruthy();
    expect(within(cells()[2]).getByTestId("nb-image").getAttribute("src")).toBe(`data:image/png;base64,${PNG}`);
    await waitFor(async () => {
      const nb = await saved();
      expect(nb.cells.map((c) => c.execution_count ?? null)).toEqual([null, 1, 2, 3]);
      expect(nb.cells[2].outputs?.[0]).toMatchObject({ output_type: "display_data", data: { "image/png": PNG } });
    }, { timeout: 3000 });
    expect(screen.getByTestId("nb-save-state").textContent).toBe("All changes saved");
  });

  it("an error stops the cells after it, folds nothing short, and the next run carries on", async () => {
    open();
    await kernelIdle();
    await type(1, "boom");
    fireEvent.click(screen.getByTestId("nb-run-all"));
    await waitFor(() => expect(cells()[1].dataset.status).toBe("error"));
    await waitFor(() => expect(cells()[2].dataset.status).toBe("idle"));
    expect(within(cells()[1]).getByTestId("nb-error").textContent).toContain("NameError: name 'dff' is not defined");
    expect(within(cells()[2]).getByTestId("nb-count").textContent).toBe("[ ]");
  });

  it("Shift+Enter runs the cell and moves on; at the last cell it adds a new one in edit mode", async () => {
    open();
    await kernelIdle();
    await type(1, "first");
    fireEvent.keyDown(within(cells()[1]).getByRole("textbox"), { key: "Enter", shiftKey: true });
    await waitFor(() => expect(within(cells()[2]).getByRole("textbox")).toBeTruthy());   // the next cell is selected
    await waitFor(() => expect(cells()[1].dataset.status).toBe("ok"));
    expect(within(cells()[1]).getByTestId("nb-outputs").textContent).toBe("first\n");
    await type(3, "last");
    fireEvent.keyDown(within(cells()[3]).getByRole("textbox"), { key: "Enter", shiftKey: true });
    await waitFor(() => expect(cells()).toHaveLength(5));
    expect(cellsArea().dataset.mode).toBe("edit");
    expect(within(cells()[4]).getByRole("textbox")).toBeTruthy();
  });

  it("command mode keys: B adds below, M makes text, DD deletes, Z puts it back, A adds above", async () => {
    open();
    await waitFor(() => expect(cells()).toHaveLength(4));
    fireEvent.mouseDown(cells()[1]);
    key("Escape");
    key("b");
    expect(cells()).toHaveLength(5);
    expect(cells()[2].dataset.cellType).toBe("code");
    key("m");
    expect(cells()[2].dataset.cellType).toBe("markdown");
    key("d"); key("d");
    expect(cells()).toHaveLength(4);
    key("z");
    expect(cells()).toHaveLength(5);
    key("a");
    expect(cells()).toHaveLength(6);
    key("ArrowDown");
    key("?");
    expect(screen.getByTestId("nb-keys")).toBeTruthy();
  });

  it("shows sanitised HTML and never runs a script output (D6)", async () => {
    open();
    await kernelIdle();
    await type(1, "html");
    await type(2, "js");
    fireEvent.click(screen.getByTestId("nb-run-all"));
    const html = await waitFor(() => within(cells()[1]).getByTestId("nb-html"));
    expect(html.querySelector("td")?.textContent).toBe("spam");
    expect(html.innerHTML).not.toMatch(/script|onerror/);
    expect(within(cells()[2]).getByTestId("nb-not-shown").textContent).toContain("application/javascript");
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  });

  it("restart asks first, clears the variables and numbers cells from 1 again", async () => {
    open();
    await kernelIdle();
    fireEvent.click(screen.getByTestId("nb-run-all"));
    await waitFor(() => expect(cells()[3].dataset.status).toBe("ok"));
    fireEvent.click(screen.getByTestId("nb-restart"));
    fireEvent.click(screen.getByTestId("nb-restart-confirm"));
    await kernelIdle();
    await type(1, "has df");
    fireEvent.click(within(cells()[1]).getByTestId("nb-run-cell"));
    await waitFor(() => expect(within(cells()[1]).getByText("false")).toBeTruthy());
    expect(within(cells()[1]).getByTestId("nb-count").textContent).toBe("[1]");
  });

  it("interrupt stops a long cell with KeyboardInterrupt", async () => {
    open();
    await kernelIdle();
    await type(1, "slow");
    fireEvent.click(within(cells()[1]).getByTestId("nb-run-cell"));
    await waitFor(() => expect(cells()[1].dataset.status).toBe("running"));
    fireEvent.click(screen.getByTestId("nb-interrupt"));
    await waitFor(() => expect(cells()[1].dataset.status).toBe("error"));
    expect(within(cells()[1]).getByTestId("nb-error").textContent).toContain("KeyboardInterrupt");
  });

  it("a notebook changed elsewhere is not overwritten: Keep mine saves over it, Load theirs reloads", async () => {
    open();
    await waitFor(() => expect(cells()).toHaveLength(4));
    const theirs = (await labsApi.readFile(sessionId, PATH)).replace("Getting started: SMS spam", "Changed in JupyterLab");
    await labsApi.writeFile(sessionId, PATH, theirs);
    await type(1, "mine = 1");
    await waitFor(() => expect(screen.getByTestId("nb-conflict")).toBeTruthy(), { timeout: 4000 });
    fireEvent.click(screen.getByTestId("nb-load-theirs"));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Changed in JupyterLab" })).toBeTruthy());
    expect(screen.queryByTestId("nb-conflict")).toBeNull();

    await labsApi.writeFile(sessionId, PATH, theirs.replace("Changed in JupyterLab", "Changed again"));
    await type(1, "mine = 2");
    await waitFor(() => expect(screen.getByTestId("nb-conflict")).toBeTruthy(), { timeout: 4000 });
    fireEvent.click(screen.getByTestId("nb-keep-mine"));
    await waitFor(async () => expect((await saved()).cells[1].source).toBe("mine = 2"));
    expect((await saved()).cells[0].source).toContain("Changed in JupyterLab");
  }, 15_000);   // two 2-second autosaves

  it("a file that is not a notebook says why and offers to open it as text", async () => {
    await labsApi.writeFile(sessionId, PATH, "{ not json");
    const qc = new QueryClient();
    const onOpenAsText = vi.fn();
    render(<QueryClientProvider client={qc}><NotebookTab sessionId={sessionId} path={PATH} active practice onMessage={() => {}} onOpenAsText={onOpenAsText} /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("not a notebook"));
    await act(async () => { fireEvent.click(screen.getByText("Open as text")); });
    expect(onOpenAsText).toHaveBeenCalled();
  });

  it("runs what the editor shows, even when React has not caught up with the last keystrokes", async () => {
    open();
    await kernelIdle();
    await type(1, "print");
    const box = within(cells()[1]).getByRole("textbox") as HTMLTextAreaElement;
    box.dataset.latest = "late text";
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(cells()[1].dataset.status).toBe("ok"));
    expect(within(cells()[1]).getByTestId("nb-outputs").textContent).toContain("late text");
    await waitFor(async () => expect((await saved()).cells[1].source).toBe("late text"));
  });
});
