/**
 * Risk 4: the mocks must show every failure the contract can return. Each error code and fail reason needs a
 * preset that lists it in `covers`, and running that preset's probe must really produce it.
 */
import { describe, expect, it } from "vitest";
import { LabsApiError } from "../api/client";
import { labsApi } from "../api/endpoints";
import { ErrorCode, FailReason } from "../api/schemas";
import { advanceMockClock } from "./clock";
import { PRESETS, setPreset, type PresetId, type PresetInfo } from "./presets";

const ALL: readonly PresetInfo[] = PRESETS;

type Covered = ErrorCode | FailReason;
const DEPLOY = "asm-deploy-web";

/** Fail reasons that surface as an error on the start call rather than a failed session. */
const FAIL_AS_CODE: Partial<Record<FailReason, ErrorCode>> = {
  not_entitled: "NOT_ENTITLED", quota: "QUOTA_EXHAUSTED", labs_unavailable: "LABS_UNAVAILABLE",
};

async function observe(fn: () => Promise<unknown>): Promise<string | undefined> {
  try {
    const out = await fn();
    return (out as { failReason?: string } | undefined)?.failReason;
  } catch (e) {
    if (e instanceof LabsApiError) return e.code;
    throw e;
  }
}

const key = () => crypto.randomUUID();
async function runningPractice() {
  const s = await labsApi.startPractice({ kind: "linux" }, key());
  advanceMockClock(3000);
  return s.sessionId;
}

function probe(preset: PresetId, code: Covered): () => Promise<unknown> {
  switch (code) {
    case "SESSION_NOT_FOUND": return () => labsApi.session("no-such-session");
    case "NOT_FOUND": return () => labsApi.assessment("no-such-assessment");
    case "TRACK_LOCKED": return () => labsApi.enrolInTrack("campus-event-booking");
    case "NOT_ENTITLED": case "not_entitled": return () => labsApi.startPractice({ kind: "docker_k8s" }, key());
    case "QUOTA_EXHAUSTED": case "quota": case "LABS_UNAVAILABLE": case "labs_unavailable": case "RATE_LIMITED":
      return () => labsApi.startPractice({ kind: "linux" }, key());
    case "PRACTICE_RUNNING":
      return preset === "practice-while-assessment-open"
        ? () => labsApi.startAssessment(DEPLOY, key())
        : () => labsApi.startPractice({ kind: "linux" }, key());
    case "queue_timeout": case "spawn_error": case "host_lost": case "admin_kill":
      return async () => {
        const s = await labsApi.startPractice({ kind: "linux" }, key());
        advanceMockClock(20_000);
        return labsApi.session(s.sessionId);
      };
    case "FILE_TOO_LARGE": case "HOME_QUOTA_FULL": case "CONFLICT":
      return async () => {
        const id = await runningPractice();
        const form = new FormData();
        form.set("file", new File(["hello"], "notes.md"));
        return labsApi.upload(id, "", form);
      };
    case "TRANSFER_DISABLED_IN_ASSESSMENT":
      return async () => labsApi.downloadHome((await labsApi.activeSessions())[0].sessionId);
    case "ASSESSMENT_NOT_OPEN": case "ASSESSMENT_CLOSED": return () => labsApi.startAssessment(DEPLOY, key());
    case "SELF_CHECKS_EXHAUSTED": return () => labsApi.selfCheck(DEPLOY);
    case "ALREADY_SUBMITTED": return () => labsApi.submit(DEPLOY);
    case "ATTEMPT_INTERRUPTED":
      return async () => {
        await labsApi.startAssessment(DEPLOY, key());
        advanceMockClock(13_000);
        return labsApi.selfCheck(DEPLOY);
      };
    case "VIEW_REQUEST_NEEDED": case "SPECTATE_READONLY_UNAVAILABLE": return () => labsApi.spectate("sess-karthik");
  }
}

const covered = (c: Covered) => ALL.filter((p) => p.covers?.includes(c));

describe("every contract failure has a preset", () => {
  it.each([...ErrorCode.options, ...FailReason.options])("%s is covered by a preset", (c) => {
    expect(covered(c).map((p) => p.id)).not.toEqual([]);
  });
});

describe("each preset really produces what it covers", () => {
  const cases = ALL.flatMap((p) => (p.covers ?? []).map((c) => [p.id as PresetId, c] as const));
  it.each(cases)("%s -> %s", async (presetId, c) => {
    setPreset(presetId);
    const expected = (FAIL_AS_CODE as Record<string, string>)[c] ?? c;
    expect(await observe(probe(presetId, c))).toBe(expected);
  });
});
