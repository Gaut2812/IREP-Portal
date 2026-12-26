import { it, describe, expect } from "vitest";
import { defaults, file, starter } from "./model";
import { checkBook, decodeFiles, validate } from "./storage";
import { MockRuntimeAdapter, RemoteRuntimeAdapter, initial, periodKey, duration } from "./runtime";
const mock = new MockRuntimeAdapter();
const policy = defaults.policy;
const gpu = defaults.machines[2];
const idle = initial({ period: "today", cpu: 0, gpu: 0 });
const requested = mock.transition(idle, "connect", 0, gpu);
const connected = mock.tick(requested, 7000, gpu, policy);

describe("Project runtime", () => {
  it("does not bill editing, queueing, allocation or stopped time", () => {
    expect(mock.tick(idle, 7000, gpu, policy).usage.gpu).toBe(0);
    expect(mock.tick(requested, 2000, gpu, policy).phase).toBe("Waiting in queue");
    expect(mock.tick(requested, 5000, gpu, policy).phase).toBe("Allocating");
    expect(connected.usage.gpu).toBe(0);
    const used = mock.tick(connected, 37000, gpu, policy);
    expect(used.usage.gpu).toBe(30);
    expect(mock.tick(mock.transition(used, "stop", 37000, gpu), 90000, gpu, policy).usage.gpu).toBe(30);
    expect(mock.transition(requested, "cancel", 1000, gpu).phase).toBe("Disconnected");
  });
  it.each([30, 15, 5, 1])("warns at %i minutes", (mins) => {
    const usage = { ...connected.usage, gpu: (120 - mins) * 60 };
    expect(mock.tick({ ...connected, usage }, 7000, gpu, policy).warning).toContain(mins + " min");
  });
  it("caps elapsed use and fails closed", () => {
    const expired = mock.tick(connected, 99999999, gpu, policy);
    expect(expired.phase).toBe("Stopped");
    expect(expired.usage.gpu).toBe(policy.idle * 60);
    expect(mock.tick(connected, 70000, gpu, { ...policy, gpu: 1 }).phase).toBe("Quota exhausted");
    expect(new RemoteRuntimeAdapter().transition(idle).phase).toBe("Failed");
    expect(duration(7200)).toBe("02:00:00");
    expect(periodKey("Course", 0, "A")).not.toBe(periodKey("Course", 0, "B"));
  });
  it("keeps supported notebook templates parseable", () => {
    for (const lab of defaults.labs.filter((l) => l.modes.includes("Notebook"))) {
      const f = starter({ lab, mode: "Notebook", name: "test", tech: lab.tech[0] });
      expect(checkBook(f[0].text).cells.length).toBeGreaterThan(1);
    }
  });
  it("rejects traversal, collisions, malformed books and disguised directories", () => {
    expect(() => validate([file("../private")])).toThrow();
    expect(() => validate([file("src"), file("src/main.py")])).toThrow();
    expect(() => validate([file("main.py"), file("main.py")])).toThrow();
    expect(() => decodeFiles([{ path: "x.ipynb", text: "bad" }])).toThrow();
  });
});
