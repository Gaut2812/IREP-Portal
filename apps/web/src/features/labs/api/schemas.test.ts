import { describe, expect, it } from "vitest";
import { AssessmentForStudent, LabSession, SessionEvent } from "./schemas";

const now = "2026-12-12T10:00:00.000Z";

const student = {
  assessmentId: "a1", title: "T", kind: "linux", setBy: "Arun Kumar", briefMd: "", opensAt: now, closesAt: now,
  timeLimitMin: 60, totalPoints: 10, selfChecksAllowed: 3, selfChecksUsed: 0,
  tasks: [{ taskId: "t1", ordinal: 1, textMd: "Do it", points: 10 }], state: "open", serverNow: now,
};

describe("student assessment parsing (no check scripts in the browser)", () => {
  it("accepts the contract's fields", () => {
    expect(AssessmentForStudent.safeParse(student).success).toBe(true);
  });
  it("rejects a task that carries its check", () => {
    const leaked = { ...student, tasks: [{ ...student.tasks[0], check: { type: "script", params: {}, script: "exit 0" } }] };
    expect(AssessmentForStudent.safeParse(leaked).success).toBe(false);
  });
  it("rejects an assessment that carries its setup script", () => {
    expect(AssessmentForStudent.safeParse({ ...student, setupScript: "useradd x" }).success).toBe(false);
  });
});

describe("LabSession", () => {
  const base = { sessionId: "s1", kind: "linux", mode: "assessment", state: "running", canExtend: false, terminals: [], serverNow: now };
  it("allows no idle stop in assessments", () => {
    expect(LabSession.safeParse({ ...base, idleStopAfterMin: null }).success).toBe(true);
  });
  it("requires the server clock", () => {
    const noClock: Partial<typeof base> = { ...base };
    delete noClock.serverNow;
    expect(LabSession.safeParse({ ...noClock, idleStopAfterMin: null }).success).toBe(false);
  });
});

describe("session events", () => {
  it("parses the v1.5 additions", () => {
    expect(SessionEvent.safeParse({ t: "deadline_extended", deadlineAt: now, addedMin: 15, by: "trainer", trainerName: "Arun Kumar" }).success).toBe(true);
    expect(SessionEvent.safeParse({ t: "view_request", requestId: "r1", trainerName: "Arun Kumar", expiresAt: now }).success).toBe(true);
  });
  it("drops unknown messages", () => {
    expect(SessionEvent.safeParse({ t: "keystrokes", data: "ls" }).success).toBe(false);
  });
});
