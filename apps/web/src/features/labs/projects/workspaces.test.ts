import { afterEach, expect, it, vi } from "vitest";
import { kindOf, toolOf } from "./domain/kind";
import { discover, machineOf, profile, queueReason, runtimeBlock, type Report } from "./workspaces";

const host: Report = {
  profiles: ["python", "notebook", "web", "java", "cpp"],
  machines: { "CPU Standard": [1, 2] }, active: null, busy: false, gpu: false,
  remaining: 100, quota: 100, idle: 90, lifetime: 100, history: [],
};
afterEach(() => vi.unstubAllGlobals());

it("matches live CPU images and blocks unavailable machines, time and seats", () => {
  expect(profile("HTML", "web", "Code Editor")).toBe("web");
  expect(profile("Python", "py", "Notebook")).toBe("notebook");
  expect(profile("C++", "cpp", "Code Editor")).toBe("cpp");
  expect(profile("Java", "java", "Code Editor")).toBe("java");
  expect(profile("Python", "py", "Code Editor")).toBe("python");
  const check = (change: Partial<Report>) => runtimeBlock({ ...host, ...change }, "web", "CPU Standard");
  expect(check({})).toBe("");
  expect(check({ remaining: 0 })).toMatch(/exhausted/);
  const gpu = { ...host, profiles: ["torch"], machines: { "GPU Standard": [2, 4] as [number, number] }, gpuRemaining: 60 };
  expect(runtimeBlock(gpu, "torch", "GPU Standard")).toBe("");
  expect(runtimeBlock({ ...gpu, gpuRemaining: 0 }, "torch", "GPU Standard")).toMatch(/GPU quota/);
  expect(runtimeBlock(host, "python", "GPU Standard")).toMatch(/needs PyTorch/);
  expect(runtimeBlock({ ...host, busy: true }, "python", "", true)).toBe("");
  expect(check({ machines: {} })).toMatch(/Select/);
  expect(check({ profiles: [] })).toMatch(/Missing web/);
});

it("lets a student queue when the server is full, and says why", () => {
  const full = { ...host, seats: 3, used: 3, busy: true };
  expect(runtimeBlock(full, "web", "CPU Standard")).toBe("");
  expect(queueReason(full, "web", "CPU Standard")).toMatch(/seats are occupied/);
  expect(queueReason({ ...host, seats: 3, used: 1, gpuBusy: true }, "torch", "GPU Standard")).toMatch(/GPU is in use/);
  expect(queueReason({ ...host, seats: 3, used: 1, gpuBusy: true }, "web", "CPU Standard")).toBe("");
  expect(queueReason({ ...host, waits: { web: "The lab server has 900 MB of free memory." } }, "web", "CPU Standard")).toMatch(/900 MB/);
});

it("sends machine labs to a virtual machine only", () => {
  expect(["linux", "net", "ops", "cloud"].map((lab) => profile("Bash", lab, "Terminal Workspace"))).toEqual(["linux", "network", "devops", "cloud"]);
  const lab = (id: string) => ({ lab: { id }, runtime: "CPU Standard" }) as Parameters<typeof machineOf>[0];
  expect(machineOf(lab("linux"))).toBe("Virtual Machine");
  expect(machineOf(lab("py"))).toBe("CPU Standard");
  expect(runtimeBlock({ ...host, profiles: ["linux"] }, "linux", "Virtual Machine")).toMatch(/not available on the lab server/);
  const ready = { ...host, vm: true, profiles: ["linux"], machines: { "Virtual Machine": [2, 2] as [number, number] } };
  expect(runtimeBlock(ready, "linux", "Virtual Machine")).toBe("");
});

it("drops stale data on errors and recovers on a fresh request", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json(host))
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(Response.json({ profiles: [] }))
    .mockResolvedValueOnce(Response.json({ detail: { code: "manager_auth", message: "Manager authentication failed" } }, { status: 503 }))
    .mockResolvedValueOnce(Response.json(host)));
  expect((await discover()).host).toEqual(host);
  expect((await discover()).host).toBeNull();
  expect((await discover()).host).toBeNull();
  expect((await discover()).discoveryError).toContain("manager_auth");
  expect((await discover()).host).toEqual(host);
});

it("gives every lab its own screen, and an editor server only where one is shown", () => {
  const kind = (id: string, mode: string) => kindOf({ lab: { id }, mode } as Parameters<typeof kindOf>[0]);
  expect(["linux", "net", "ops", "cloud"].map((id) => kind(id, "Terminal Workspace"))).toEqual(["linux", "network", "devops", "cloud"]);
  expect([kind("data", "Notebook"), kind("ai", "Notebook"), kind("web", "Full Stack IDE"), kind("sql", "Database Workspace"), kind("py", "Code Editor")])
    .toEqual(["data", "ai", "web", "database", "code"]);
  expect(kind("ops", "Code Editor")).toBe("code");
  expect((["code", "data", "ai", "linux", "web", "database"] as const).map(toolOf)).toEqual(["code", "lab", "lab", "ui", "ui", "ui"]);
  expect(profile("SQL", "sql", "Database Workspace")).toBe("database");
  expect(profile("SQL", "sql", "SQL Workspace")).toBe("python"); // Projects made before keep their environment.
});
