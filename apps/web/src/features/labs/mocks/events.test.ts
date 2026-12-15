/** Mock session events (labs.ws.md §1) and the client's frame parsing. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { newIdempotencyKey } from "../api/client";
import { labsApi } from "../api/endpoints";
import { parseEvent, type SessionEventMsg, type SessionEvents } from "../transport/events";
import { MIN, advanceMockClock } from "./clock";
import { createMockEvents, IDLE_WARNING_AFTER_MS } from "./events";
import { setPreset } from "./presets";

let open: SessionEvents | undefined;
afterEach(() => { open?.close(); open = undefined; });

function listen(sessionId: string) {
  const got: SessionEventMsg[] = [];
  const ev = createMockEvents(sessionId);
  ev.onEvent((e) => got.push(e));
  ev.start();
  open = ev;
  const tick = () => (ev as unknown as { tick(): void }).tick();
  return { got, tick, types: () => got.map((e) => e.t) };
}

describe("mock session events", () => {
  it("sends the state first, then each change", async () => {
    const s = await labsApi.startPractice({ kind: "linux", stopActive: false }, newIdempotencyKey());
    const { got, tick } = listen(s.sessionId);
    expect(got[0]).toMatchObject({ t: "state", session: { state: "requested" } });
    advanceMockClock(3000);
    tick();
    expect(got.at(-1)).toMatchObject({ t: "state", session: { state: "running" } });
  });

  it("warns before the idle stop; I'm here calls it off, silence stops the lab", async () => {
    setPreset("idle-warning");
    const s = await labsApi.startPractice({ kind: "linux", stopActive: false }, newIdempotencyKey());
    const { got, tick } = listen(s.sessionId);
    advanceMockClock(2500 + IDLE_WARNING_AFTER_MS);
    tick();
    expect(got.find((e) => e.t === "idle_warning")).toMatchObject({ idleMin: 15 });
    await labsApi.keepAlive(s.sessionId);
    advanceMockClock(6 * MIN);
    tick();
    expect((await labsApi.session(s.sessionId)).state).toBe("running");

    setPreset("idle-warning");
    const s2 = await labsApi.startPractice({ kind: "docker_k8s", stopActive: true }, newIdempotencyKey());
    const second = listen(s2.sessionId);
    advanceMockClock(2500 + IDLE_WARNING_AFTER_MS);
    second.tick();
    advanceMockClock(5 * MIN + 1000);
    second.tick();
    const after = await labsApi.session(s2.sessionId);
    expect(after).toMatchObject({ state: "stopped", endReason: "idle" });
  });

  it("warns at 1 minute and auto-submits an assessment at 0:00", async () => {
    setPreset("assessment-time-up");
    const s = await labsApi.startAssessment("asm-deploy-web", newIdempotencyKey());
    const { got, tick, types } = listen(s.sessionId);
    advanceMockClock(3000);
    tick();
    expect(types()).toContain("auto_submit_warning");
    expect(got.find((e) => e.t === "auto_submit_warning")).toMatchObject({ secondsLeft: 60 });
    advanceMockClock(30_000);
    tick();
    await vi.waitFor(() => expect(types()).toContain("submitted"));   // graded first (async: notebook checks run a kernel)
    const sub = got.find((e) => e.t === "submitted");
    expect(sub).toMatchObject({ t: "submitted", auto: true, result: { auto: true } });
    expect((await labsApi.myResult("asm-deploy-web")).auto).toBe(true);
  });
});

describe("parseEvent", () => {
  it("passes contract events and turns anything else into a notice", () => {
    expect(parseEvent(JSON.stringify({ t: "auto_submit_warning", secondsLeft: 300 }))).toEqual({ t: "auto_submit_warning", secondsLeft: 300 });
    expect(parseEvent("{not json")).toMatchObject({ t: "notice", level: "warn" });
    expect(parseEvent(JSON.stringify({ t: "made_up" }))).toMatchObject({ t: "notice" });
  });
});
