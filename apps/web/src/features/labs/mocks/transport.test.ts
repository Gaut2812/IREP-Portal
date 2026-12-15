/** MockTransport: the browser end of the mock lab machine (step 6). */
import { describe, expect, it } from "vitest";
import { labsApi } from "../api/endpoints";
import { newIdempotencyKey } from "../api/client";
import { advanceMockClock } from "./clock";
import { MockTransport } from "./transport";

const dec = new TextDecoder();
const tick = (ms = 200) => new Promise((r) => setTimeout(r, ms));

async function openTerminal() {
  const s = await labsApi.startPractice({ kind: "linux", stopActive: false }, newIdempotencyKey());
  advanceMockClock(3000);
  const live = await labsApi.session(s.sessionId);
  const grant = await labsApi.openTerminal(s.sessionId, { terminalId: live.terminals[0].terminalId });
  const t = new MockTransport();
  let out = "";
  const statuses: string[] = [];
  t.onData((d) => { out += dec.decode(d); });
  t.onStatus((st) => statuses.push(st));
  t.connect({ wsUrl: grant.wsUrl, cols: 80, rows: 24 });
  await tick();
  return { t, s, grant, read: () => out, clear: () => { out = ""; }, statuses };
}

describe("MockTransport", () => {
  it("opens with the banner and runs commands on the session's machine", async () => {
    const { t, read, clear, statuses } = await openTerminal();
    expect(statuses).toEqual(["connecting", "open"]);
    expect(read()).toContain("IREP practice lab");
    clear();
    t.send("pwd\r");
    expect(read()).toContain("/home/priya");
    t.close();
  });

  it("keeps the shell across reconnects (same cwd, no second banner)", async () => {
    const first = await openTerminal();
    first.t.send("cd projects\r");
    first.t.close();
    const again = new MockTransport();
    let out = "";
    again.onData((d) => { out += dec.decode(d); });
    again.connect({ wsUrl: first.grant.wsUrl, cols: 80, rows: 24 });
    await tick();
    expect(out).not.toContain("IREP practice lab");
    again.send("pwd\r");
    expect(out).toContain("/home/priya/projects");
    again.close();
  });

  it("refuses a terminal the session does not have", async () => {
    const { s } = await openTerminal();
    await expect(labsApi.openTerminal(s.sessionId, { terminalId: "term-nope" })).rejects.toMatchObject({ status: 404 });
  });
});
