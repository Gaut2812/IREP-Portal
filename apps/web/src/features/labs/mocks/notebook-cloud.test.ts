/**
 * AI Notebook and Cloud Lab on the mock server (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §4, step N1):
 * the new kinds launch like the others, and the kernel, dataset, cloud and notebook-view endpoints follow the contract.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { LabsApiError } from "../api/client";
import { labsApi } from "../api/endpoints";
import type { LabKind } from "../api/schemas";
import { KernelClient } from "../transport/kernel";
import { advanceMockClock } from "./clock";
import { ScriptedExecutor } from "./kernel/executor";
import { mockKernel, setMockExecutorFactory } from "./kernel/registry";

const key = () => crypto.randomUUID();
const codeOf = async (p: Promise<unknown>) => p.then(() => undefined, (e: LabsApiError) => e.code);
const sha256 = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");

async function running(kind: LabKind) {
  const s = await labsApi.startPractice({ kind }, key());
  advanceMockClock(3000);
  return labsApi.session(s.sessionId);
}

afterEach(() => setMockExecutorFactory(null));

describe("AI Notebook", () => {
  it("launches, opens the starter notebook and reports kernel memory", async () => {
    const s = await running("ai_notebook");
    expect(s.state).toBe("running");
    expect(s.notebook).toEqual({ defaultPath: "notebooks/getting-started.ipynb", jupyterLab: true });
    expect(s.resources).toMatchObject({ memLimitMb: 4096, kernelMemMb: 0, memMb: 940 });   // no kernel yet
    const nb = JSON.parse(await labsApi.readFile(s.sessionId, "notebooks/getting-started.ipynb"));
    expect(nb.nbformat).toBe(4);
    expect(nb.cells.map((c: { id: string }) => c.id)).toEqual(["intro", "load", "balance", "model"]);
  });

  it("opens, re-grants, restarts, interrupts and shuts down a kernel", async () => {
    const s = await running("ai_notebook");
    const k = await labsApi.openKernel(s.sessionId, { notebookPath: "notebooks/getting-started.ipynb" });
    expect(k).toMatchObject({ adapter: "agent", wsUrl: `mock://lab-sessions/${s.sessionId}/kernels/${k.kernelId}` });
    expect((await labsApi.openKernel(s.sessionId, { kernelId: k.kernelId })).kernelId).toBe(k.kernelId);
    await labsApi.restartKernel(s.sessionId, k.kernelId);
    await labsApi.interruptKernel(s.sessionId, k.kernelId);
    expect(await labsApi.variables(s.sessionId, k.kernelId)).toEqual([]);
    await labsApi.shutdownKernel(s.sessionId, k.kernelId);
    expect(await codeOf(labsApi.restartKernel(s.sessionId, k.kernelId))).toBe("NOT_FOUND");
    expect(await codeOf(labsApi.openKernel(s.sessionId, { kernelId: "kernel-none" }))).toBe("NOT_FOUND");
  });

  it("lists the read-only datasets, which the student cannot change", async () => {
    const s = await running("ai_notebook");
    const [ds] = await labsApi.datasets(s.sessionId);
    expect(ds).toMatchObject({ name: "sms-spam", path: "/datasets/sms-spam", readOnly: true });
    expect(ds.files.map((f) => f.name).sort()).toEqual(["test.csv", "train.csv"]);
  });

  it("refuses a save over a notebook that changed elsewhere (ifMatch), and accepts the current one", async () => {
    const s = await running("ai_notebook");
    const path = "notebooks/getting-started.ipynb";
    const loaded = await labsApi.readFile(s.sessionId, path);
    const loadedHash = await sha256(loaded);
    await labsApi.writeFile(s.sessionId, path, loaded.replace("Getting started", "Changed in JupyterLab"));
    expect(await codeOf(labsApi.writeFile(s.sessionId, path, loaded, loadedHash))).toBe("CONFLICT");
    const now = await labsApi.readFile(s.sessionId, path);
    await labsApi.writeFile(s.sessionId, path, now, await sha256(now));
  });

  it("takes notebooks up to 10 MB but other files only up to 1 MB", async () => {
    const s = await running("ai_notebook");
    const twoMb = "x".repeat(2 * 1024 * 1024);
    await labsApi.writeFile(s.sessionId, "big.ipynb", twoMb);
    expect(await codeOf(labsApi.writeFile(s.sessionId, "big.txt", twoMb))).toBe("FILE_TOO_LARGE");
  });

  it("a kernel grant from the mock API runs cells through the Jupyter client; restart and shutdown reach the kernel", async () => {
    setMockExecutorFactory(() => new ScriptedExecutor((code, emit) => {
      emit({ type: "stream", name: "stdout", text: `ran ${code}\n` });
      return "ok";
    }));
    const s = await running("ai_notebook");
    const grant = await labsApi.openKernel(s.sessionId, { notebookPath: "notebooks/getting-started.ipynb" });
    const client = new KernelClient({
      grant,
      regrant: () => labsApi.openKernel(s.sessionId, { kernelId: grant.kernelId }),
      interrupt: () => labsApi.interruptKernel(s.sessionId, grant.kernelId),
      restart: () => labsApi.restartKernel(s.sessionId, grant.kernelId),
    });
    await client.connect();
    expect((await client.execute("a").done)).toMatchObject({ status: "ok", executionCount: 1, outputs: [{ output_type: "stream", text: "ran a\n" }] });
    await client.restart();
    await vi.waitFor(() => expect(client.status).toBe("idle"));
    expect((await client.execute("b").done).executionCount).toBe(1);
    client.close();
    await labsApi.shutdownKernel(s.sessionId, grant.kernelId);
    expect(mockKernel(grant.kernelId)).toBeUndefined();
  });

  it("has no kernel on other kinds", async () => {
    const s = await running("linux");
    expect(await codeOf(labsApi.openKernel(s.sessionId))).toBe("CONFLICT");
    expect(await labsApi.datasets(s.sessionId)).toEqual([]);
  });

  it("keeps practice notebooks private until the student allows viewing (decision 4)", async () => {
    const s = await running("ai_notebook");
    expect(await codeOf(labsApi.viewNotebook(s.sessionId, "notebooks/getting-started.ipynb"))).toBe("VIEW_REQUEST_NEEDED");
  });
});

describe("Cloud Lab", () => {
  it("launches with its cloud, lab-only keys and no cost yet", async () => {
    const s = await running("cloud");
    expect(s.cloud).toEqual({ region: "ap-south-1", accountId: "000000000000", consoleReady: true });
    expect(s.resources?.cloudResourceCount).toBe(0);
    expect(await labsApi.cloudResources(s.sessionId)).toEqual([]);
    const creds = await labsApi.cloudCredentials(s.sessionId);
    expect(creds).toMatchObject({ region: "ap-south-1", endpointUrl: "http://localhost:4566" });
    expect(await labsApi.cloudCost(s.sessionId)).toMatchObject({ monthlyInr: 0, lines: [] });
    await labsApi.resetCloud(s.sessionId);
    expect(await labsApi.tree(s.sessionId)).toMatchObject({ entries: expect.arrayContaining([expect.objectContaining({ name: "main.tf" })]) });
  });

  it("has no cloud on other kinds", async () => {
    const s = await running("docker_k8s");
    expect(await codeOf(labsApi.cloudResources(s.sessionId))).toBe("CONFLICT");
    expect(await codeOf(labsApi.resetCloud(s.sessionId))).toBe("CONFLICT");
  });
});

describe("check templates by kind", () => {
  it("offers each lab only the checks it can run", async () => {
    const types = async (kind?: LabKind) => (await labsApi.checkTemplates(kind)).map((t) => t.type);
    const notebook = await types("ai_notebook");
    const cloud = await types("cloud");
    const linux = await types("linux");
    expect(notebook).toEqual(expect.arrayContaining(["nb_metric", "nb_runs_clean", "file_exists"]));
    expect(notebook.some((t) => t.startsWith("aws_") || t.startsWith("k8s_"))).toBe(false);
    expect(cloud).toEqual(expect.arrayContaining(["aws_s3_public_access_blocked", "aws_iam_user_policy", "script"]));
    expect(cloud.some((t) => t.startsWith("nb_") || t.startsWith("docker_"))).toBe(false);
    expect(linux.some((t) => t.startsWith("nb_") || t.startsWith("aws_"))).toBe(false);
    expect((await types()).length).toBe(28);
  });
});
