/**
 * In-memory mock server state. Reset whenever the preset changes, so each preset starts from a known state.
 *
 * Session state follows a timeline chosen by the preset at launch (queue, spawn failure, host lost, ...)
 * and is computed from the mock clock on every read, the way the real server's state moves on its own.
 */
import type { components } from "../api/types.gen";
import { HOUR, MIN, mockIso, mockNow } from "./clock";
import { classmateLiveRows, labRequests } from "./batch";
import { assessments, ME, type MockAssessment, notebookMemMb, totalPoints, WEEKLY_PRACTICE_LIMIT_MIN } from "./fixtures";
import { type CheckOutcome, runCheck } from "./machine/checks";
import { runChecks } from "./machine/notebook-checks";
import { ASSESSMENT_38MIN_CELLS, ASSESSMENT_NOTEBOOK, HOME, MockMachine, PRESET_CELLS, STARTER_NOTEBOOK, addStarterCell, assessmentHome, setNotebookCells } from "./machine/machine";
import { getPreset, type PresetId } from "./presets";
import { mockKernel, resetMockKernels } from "./kernel/registry";

type Schemas = components["schemas"];
type Step = { at: number; state: Schemas["SessionState"]; failReason?: Schemas["FailReason"]; endReason?: Schemas["EndReason"]; queuePosition?: number; queueEtaSec?: number };

export interface MockSession {
  sessionId: string;
  kind: Schemas["LabKind"];
  mode: Schemas["SessionMode"];
  assessmentId?: string;
  attemptId?: string;
  createdAt: number;
  timeline: Step[];
  stopped?: { at: number; endReason: Schemas["EndReason"]; note?: string };
  expiresAt: number;
  deadlineAt?: number;
  extended: boolean;
  terminals: Array<{ terminalId: string; name: string }>;
  trainerMessage?: { from: string; text: string; at: string };
  /** Mock events hub bookkeeping (mocks/events.ts): the idle warning and the assessment time warnings. */
  idle?: { stopsAt: number };
  idleWarned?: boolean;
  warned?: number[];
  autoSubmitted?: boolean;
}

export interface MockAttempt {
  attemptId: string;
  assessmentId: string;
  sessionId: string;
  deadlineAt: number;
  selfChecksUsed: number;
  lastCheck?: Schemas["TaskResult"][];
  submission?: Schemas["SubmissionResult"];
  resolution?: "retry" | "grade_last_check";
  /** A self-check is running (AI Notebook checks take a few seconds: one at a time). */
  checking?: boolean;
  /** A grading run for the submission is going (`gradeAndSubmit`). */
  submitting?: Promise<Schemas["SubmissionResult"]>;
}

interface Db {
  appliedPreset: PresetId | null;
  seq: number;
  sessions: Map<string, MockSession>;
  attempts: Map<string, MockAttempt>;          // by assessmentId (Priya's latest attempt)
  assessments: MockAssessment[];
  created: number;                              // trainer-created assessments
  machines: Map<string, MockMachine>;           // sessionId -> the lab machine behind it
  lastPractice: Map<Schemas["LabKind"], MockMachine>;   // the student's home folder lives on in the next practice lab
  viewRequests: Map<string, { sessionId: string; createdAt: number; status?: "accepted" | "declined" }>;
  spectateLinks: Map<string, { sessionId: string }>;
  labRequests: Schemas["LabRequest"][];
  resolvedAttempts: Map<string, "retry" | "grade_last_check">;
  idempotency: Map<string, string>;            // Idempotency-Key -> sessionId
  testRuns: Map<string, string>;               // assessmentId -> trainer preview sessionId
  kernels: Map<string, Set<string>>;           // sessionId -> open notebook kernel ids (AI Notebook)
  kernelDeaths: Map<string, { kernelId: string; reason: "oom" | "crash" }[]>;   // sessionId -> kernel_died events to send
  jupyterLabEdited: Set<string>;               // notebook-file-changed: notebooks "JupyterLab" already changed
  trackEnrolments: Map<string, Schemas["TrackEnrolment"]>;   // track slug -> Priya's enrolment (project tracks)
}

const db: Db = {
  appliedPreset: null, seq: 0, sessions: new Map(), attempts: new Map(), assessments: [], created: 0,
  machines: new Map(), lastPractice: new Map(), viewRequests: new Map(), spectateLinks: new Map(), labRequests: [], resolvedAttempts: new Map(), idempotency: new Map(), testRuns: new Map(), kernels: new Map(), kernelDeaths: new Map(), jupyterLabEdited: new Set(), trackEnrolments: new Map(),
};

export const nextId = (prefix: string) => `${prefix}-${++db.seq}`;

/** Called at the start of every handler: a new preset gets a fresh state. */
export function ensurePresetState(): Db {
  const preset = getPreset();
  if (db.appliedPreset === preset) return db;
  resetDb();
  db.appliedPreset = preset;
  seedForPreset(preset);
  return db;
}

export function resetDb(): void {
  db.appliedPreset = null;
  db.seq = 0;
  db.sessions.clear();
  db.attempts.clear();
  db.viewRequests.clear();
  db.spectateLinks.clear();
  db.resolvedAttempts.clear();
  db.trackEnrolments.clear();
  db.idempotency.clear();
  db.testRuns.clear();
  db.kernels.clear();
  db.kernelDeaths.clear();
  db.jupyterLabEdited.clear();
  resetMockKernels();
  db.created = 0;
  db.assessments = assessments();
  db.machines.clear();
  db.lastPractice.clear();
  db.labRequests = labRequests();
}

function seedForPreset(preset: PresetId): void {
  const deploy = db.assessments.find((a) => a.def.assessmentId === "asm-deploy-web")!;
  switch (preset) {
    case "practice-already-running":
    case "practice-while-assessment-open":
      createSession({ kind: "linux", mode: "practice", runningNow: true });
      break;
    case "transfer-off-in-assessment":
    case "self-checks-exhausted":
    case "already-submitted":
    case "trainer-viewing": {
      const s = startAttempt(deploy, { runningNow: true });
      const attempt = db.attempts.get(deploy.def.assessmentId)!;
      if (preset === "self-checks-exhausted") attempt.selfChecksUsed = deploy.def.selfChecksAllowed;
      if (preset === "already-submitted") submitAttempt(deploy, attempt, false);
      void s;
      break;
    }
    case "assessment-not-open":
      deploy.myState = "upcoming";
      deploy.def.opensAt = mockIso(2 * HOUR);
      deploy.def.closesAt = mockIso(6 * HOUR);
      deploy.def.status = "scheduled";
      break;
    case "assessment-closed":
      deploy.myState = "missed";
      deploy.def.opensAt = mockIso(-6 * HOUR);
      deploy.def.closesAt = mockIso(-1 * HOUR);
      deploy.def.status = "closed";
      break;
    case "assessment-in-progress": {
      // The reference's assessment workspace (p8) and Lab board (p10): 2 of 4 tasks passed, 38 min left.
      startAttempt(deploy, { runningNow: true });
      const att = db.attempts.get(deploy.def.assessmentId)!;
      const s = db.sessions.get(att.sessionId)!;
      att.deadlineAt = s.deadlineAt = mockNow() + 38 * MIN + 12_000;
      s.expiresAt = s.deadlineAt + 5 * MIN;
      const m = db.machines.get(att.sessionId)!;
      m.run("kubectl create deployment web --image=nginx:1.27 --replicas=3");
      m.cluster!.ageAll(41_000);
      att.selfChecksUsed = 1;
      att.lastCheck = evaluate(deploy, att).map((t, i) => (i === 3 ? { taskId: t.taskId, status: "not_checked" as const, points: 0 } : t));
      break;
    }
    case "notebook-assessment-38min": {
      // plan §5.4 and §6: Priya's spam filter, tasks 1 and 2 passed at her first check, 38 minutes left
      const spam = db.assessments.find((a) => a.def.assessmentId === "asm-spam-filter")!;
      startAttempt(spam, { runningNow: true });
      const att = db.attempts.get(spam.def.assessmentId)!;
      const s = db.sessions.get(att.sessionId)!;
      att.deadlineAt = s.deadlineAt = mockNow() + 38 * MIN + 12_000;
      s.expiresAt = s.deadlineAt + 5 * MIN;
      setNotebookCells(db.machines.get(att.sessionId)!, ASSESSMENT_NOTEBOOK, ASSESSMENT_38MIN_CELLS);
      att.selfChecksUsed = 1;
      att.lastCheck = spam.def.tasks.map((t, i) => ({ taskId: t.taskId ?? `t${t.ordinal}`, ...(i < 2 ? { status: "pass" as const, points: t.points } : { status: "not_checked" as const, points: 0 }) }));
      break;
    }
    case "assessment-late-start":
      deploy.def.closesAt = mockIso(18 * MIN);
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------- sessions

const happy: Step[] = [{ at: 0, state: "requested" }, { at: 500, state: "spawning" }, { at: 2500, state: "running" }];

function timelineFor(preset: PresetId, mode: Schemas["SessionMode"]): Step[] {
  switch (preset) {
    case "queue":
      return [{ at: 0, state: "requested" }, { at: 500, state: "queued", queuePosition: 3, queueEtaSec: 60 },
        { at: 6000, state: "queued", queuePosition: 1, queueEtaSec: 15 }, { at: 9000, state: "spawning" }, { at: 11000, state: "running" }];
    case "queue-timeout":
      return [{ at: 0, state: "requested" }, { at: 500, state: "queued", queuePosition: 7, queueEtaSec: 300 }, { at: 8000, state: "failed", failReason: "queue_timeout", endReason: "queue_timeout" }];
    case "spawn-fail":
      return [{ at: 0, state: "requested" }, { at: 500, state: "spawning" }, { at: 3000, state: "failed", failReason: "spawn_error", endReason: "spawn_error" }];
    case "host-lost":
      return [...happy, { at: 12000, state: "failed", failReason: "host_lost", endReason: "host_lost" }];
    case "host-lost-in-assessment":
      return mode === "assessment" ? [...happy, { at: 12000, state: "failed", failReason: "host_lost", endReason: "host_lost" }] : happy;
    case "admin-kill":
      return [...happy, { at: 12000, state: "failed", failReason: "admin_kill", endReason: "admin_kill" }];
    case "trainer-stop":
      return [...happy, { at: 12000, state: "stopped", endReason: "trainer_stop" }];
    case "assessment-in-progress":
      return mode === "assessment" ? happy : [{ at: 0, state: "requested" }, { at: 500, state: "queued", queuePosition: 12, queueEtaSec: 180 },
        { at: 18500, state: "spawning" }, { at: 24000, state: "running" }];
    default:
      return happy;
  }
}

export function createSession(o: { kind: Schemas["LabKind"]; mode: Schemas["SessionMode"]; assessmentId?: string; attemptId?: string; deadlineAt?: number; runningNow?: boolean; setupScript?: string }): MockSession {
  const preset = getPreset();
  const now = mockNow();
  const timeline = timelineFor(preset, o.mode);
  const s: MockSession = {
    sessionId: nextId("sess"),
    kind: o.kind,
    mode: o.mode,
    assessmentId: o.assessmentId,
    attemptId: o.attemptId,
    createdAt: o.runningNow ? now - 10 * MIN : now,
    timeline,
    expiresAt: o.deadlineAt !== undefined ? o.deadlineAt + 5 * MIN : preset === "expiring" ? now + 4 * MIN : now + 2 * HOUR,
    deadlineAt: o.deadlineAt,
    extended: false,
    terminals: [{ terminalId: "term-1", name: "Terminal 1" }],
    trainerMessage: preset === "trainer-message" ? { from: "Arun Kumar", text: "Remember to label your Deployment app=web.", at: mockIso() } : undefined,
  };
  if (o.runningNow) s.timeline = [{ at: 0, state: "running" }];
  db.sessions.set(s.sessionId, s);
  db.machines.set(s.sessionId, newMachine(o.kind, o.mode, o.setupScript));
  return s;
}

/**
 * Practice labs keep the student's home folder (copied from their last practice lab of that kind); assessment and
 * preview labs start clean, then run the trainer's setup script as root (6.1a, 6.4).
 */
function newMachine(kind: Schemas["LabKind"], mode: Schemas["SessionMode"], setupScript?: string): MockMachine {
  if (mode === "practice") {
    const last = db.lastPractice.get(kind);
    const m = new MockMachine(kind, last ? { from: { machine: last } } : {});
    db.lastPractice.set(kind, m);
    if (kind === "ai_notebook" && getPreset() === "notebook-oom") addStarterCell(m, PRESET_CELLS.oom);
    if (kind === "ai_notebook" && getPreset() === "notebook-kernel-slow") addStarterCell(m, PRESET_CELLS.slow);
    return m;
  }
  const m = new MockMachine(kind, { files: assessmentHome(kind) });
  for (const line of (setupScript ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))) {
    m.run(line, { user: "root", cwd: "/root" });
  }
  return m;
}

export function machineFor(sessionId: string): MockMachine | undefined {
  return db.machines.get(sessionId);
}

/** The home folder the student would download with no lab running: their last practice lab's, or a new one. */
export function savedHome(kind: Schemas["LabKind"]): MockMachine {
  return db.lastPractice.get(kind) ?? new MockMachine(kind);
}

/** Reset machine (practice): a fresh machine that keeps only the home folder. */
export function resetMachine(sessionId: string): void {
  const s = db.sessions.get(sessionId)!;
  const old = db.machines.get(sessionId)!;
  const m = new MockMachine(s.kind, { from: { machine: old } });
  db.machines.set(sessionId, m);
  db.lastPractice.set(s.kind, m);
}

function currentStep(s: MockSession): Step {
  const elapsed = mockNow() - s.createdAt;
  let step = s.timeline[0];
  for (const t of s.timeline) if (t.at <= elapsed) step = t;
  return step;
}

export function sessionIsLive(s: MockSession): boolean {
  if (s.stopped) return false;
  const st = currentStep(s).state;
  return st !== "failed" && st !== "stopped";
}

export function sessionView(s: MockSession): Schemas["LabSession"] {
  const step = currentStep(s);
  const stopped = s.stopped;
  const state: Schemas["SessionState"] = stopped ? "stopped" : step.state;
  const running = state === "running" || state === "idle";
  const startedStep = s.timeline.find((t) => t.state === "running");
  return {
    sessionId: s.sessionId,
    kind: s.kind,
    mode: s.mode,
    ...(s.assessmentId ? { assessmentId: s.assessmentId } : {}),
    ...(s.attemptId ? { attemptId: s.attemptId } : {}),
    state,
    ...(step.failReason && !stopped ? { failReason: step.failReason } : {}),
    ...(stopped ? { endReason: stopped.endReason } : step.endReason ? { endReason: step.endReason } : {}),
    ...(state === "queued" ? { queuePosition: step.queuePosition, queueEtaSec: step.queueEtaSec } : {}),
    server: "Chennai-1",
    ...(queueWaited(s) !== undefined ? { queueWaitedSec: queueWaited(s) } : {}),
    ...(s.mode === "practice" ? { homeRestoreMb: Math.round(((db.machines.get(s.sessionId)?.fs.usage(HOME) ?? 0) / 1024 / 1024) * 10) / 10 } : {}),
    ...(endedAt(s) !== undefined ? { endedAt: new Date(endedAt(s)!).toISOString() } : {}),
    ...(stopped?.note ? { endNote: stopped.note } : !stopped && step.endReason === "trainer_stop" ? { endNote: TRAINER_STOP_NOTE } : {}),
    ...((stopped?.endReason ?? step.endReason) === "trainer_stop" ? { endedBy: "Arun Kumar" } : {}),
    ...(startedStep ? { startedAt: new Date(s.createdAt + startedStep.at).toISOString() } : {}),
    expiresAt: new Date(s.expiresAt).toISOString(),
    ...(s.deadlineAt !== undefined ? { deadlineAt: new Date(s.deadlineAt).toISOString() } : {}),
    idleStopAfterMin: s.mode === "assessment" ? null : 20,
    canExtend: s.mode === "practice" && !s.extended && running,
    ...(running ? { resources: resources(s) } : {}),
    terminals: running ? s.terminals : [],
    ...(s.trainerMessage ? { trainerMessage: s.trainerMessage } : {}),
    serverNow: mockIso(),
    eventsTicket: "mock-ticket",
    // the mock stands for the pilot's JupyterHub path, which has JupyterLab (practice only, decision D2)
    ...(s.kind === "ai_notebook" ? { notebook: s.mode === "practice" ? { defaultPath: STARTER_NOTEBOOK, jupyterLab: true } : { defaultPath: ASSESSMENT_NOTEBOOK } } : {}),
    ...(s.kind === "cloud" ? { cloud: { region: "ap-south-1", accountId: "000000000000", consoleReady: running } } : {}),
  };
}

const TRAINER_STOP_NOTE = "Class is over for today. Your files are saved.";

/** Seconds spent queued: so far while queued, in total once out of the queue. Undefined if never queued. */
function queueWaited(s: MockSession): number | undefined {
  const first = s.timeline.find((t) => t.state === "queued");
  if (!first) return undefined;
  const elapsed = mockNow() - s.createdAt;
  const left = s.timeline.find((t) => t.at > first.at && t.state !== "queued");
  const end = left && left.at <= elapsed ? left.at : elapsed;
  return Math.max(0, Math.round((end - first.at) / 1000));
}

function endedAt(s: MockSession): number | undefined {
  if (s.stopped) return s.stopped.at;
  const step = currentStep(s);
  return step.state === "stopped" || step.state === "failed" ? s.createdAt + step.at : undefined;
}

/**
 * Sizes as in the reference: Linux 1 vCPU · 512 MB with a 2 GB disk (the home folder); Docker & K8s 2 vCPU · 3 GB, 10 GB.
 * AI Notebook 2 vCPU · 4 GB, 5 GB; Cloud 1 vCPU · 1 GB, 2 GB (plan AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §5).
 */
function resources(s: MockSession): Schemas["Resources"] {
  const m = db.machines.get(s.sessionId);
  const homeMb = Math.round((m?.fs.usage(HOME) ?? 0) / 1024 / 1024) + 400;
  if (s.kind === "ai_notebook") {
    const kernelMemMb = kernelsMemoryMb(s.sessionId);
    const busy = notebookBusy(s.sessionId);
    return { cpuPct: busy ? 97 : 4, memMb: (m?.memoryMb() ?? 940) + kernelMemMb, memLimitMb: notebookMemMb(), diskMb: homeMb + 900, diskLimitMb: 5120, kernelMemMb };
  }
  if (s.kind === "cloud") {
    return { cpuPct: 7, memMb: m?.memoryMb() ?? 520, memLimitMb: 1024, diskMb: homeMb, diskLimitMb: 2048, cloudResourceCount: m?.cloud?.resources().length ?? 0 };
  }
  if (s.kind === "linux") {
    return { cpuPct: 9, memMb: Math.min(500, m?.memoryMb() ?? 210), memLimitMb: 512, diskMb: homeMb, diskLimitMb: 2048 };
  }
  const pods = m?.cluster?.allPods().length ?? 0;
  return { cpuPct: Math.min(95, 31 + pods * 2), memMb: Math.min(3000, (m?.memoryMb() ?? 1400) + 1000), memLimitMb: 3072, diskMb: 2800 + homeMb - 400, diskLimitMb: 10240 };
}

/** Memory of a session's notebook kernels (Pyodide's real memory in the browser), leaving out `except`. */
export function kernelsMemoryMb(sessionId: string, except?: string): number {
  return [...db.kernels.get(sessionId) ?? []].filter((id) => id !== except).reduce((sum, id) => sum + (mockKernel(id)?.memoryMb() ?? 0), 0);
}

/** A notebook cell is running: the lab counts it as activity for the idle stop (labs.ws.md §1). */
export function notebookBusy(sessionId: string): boolean {
  return [...db.kernels.get(sessionId) ?? []].some((id) => mockKernel(id)?.busy);
}

export function liveSessions(): MockSession[] {
  return [...db.sessions.values()].filter(sessionIsLive);
}

export function stopSession(s: MockSession, endReason: Schemas["EndReason"], note?: string): void {
  if (!s.stopped) s.stopped = { at: mockNow(), endReason, ...(note ? { note } : {}) };
}

// ---------------------------------------------------------------- assessments

export function findAssessment(id: string): MockAssessment | undefined {
  return db.assessments.find((a) => a.def.assessmentId === id);
}

/** Server-owned deadline (6.11 rule 2): min(start + limit, closesAt), with the timing presets applied. */
export function deadlineFor(a: MockAssessment): number {
  const now = mockNow();
  switch (getPreset()) {
    case "assessment-5-min-left": return now + 5 * MIN;
    case "assessment-time-up": return now + 30_000;
    default: return Math.min(now + a.def.timeLimitMin * MIN, Date.parse(a.def.closesAt));
  }
}

export function startAttempt(a: MockAssessment, o: { runningNow?: boolean } = {}): MockSession {
  const attemptId = nextId("att");
  const deadlineAt = deadlineFor(a);
  const s = createSession({ kind: a.def.kind, mode: "assessment", assessmentId: a.def.assessmentId, attemptId, deadlineAt, runningNow: o.runningNow, setupScript: a.def.setupScript });
  db.attempts.set(a.def.assessmentId, { attemptId, assessmentId: a.def.assessmentId, sessionId: s.sessionId, deadlineAt, selfChecksUsed: 0 });
  a.myState = "in_progress";
  return s;
}

export function attemptFor(assessmentId: string): MockAttempt | undefined {
  return db.attempts.get(assessmentId);
}

export function attemptInterrupted(att: MockAttempt): boolean {
  const s = db.sessions.get(att.sessionId);
  return !!s && !att.submission && currentStep(s).failReason === "host_lost";
}

/** A check's outcome as the student's task row: the trainer's fail message, or what the notebook checker found. */
function taskResult(t: Schemas["AssessmentTaskDef"], r: CheckOutcome): Schemas["TaskResult"] {
  const taskId = t.taskId ?? `t${t.ordinal}`;
  const metric = r.metric ? { metric: r.metric } : {};
  if (r.status === "pass") return { taskId, status: "pass", points: t.points, ...metric };
  if (r.status === "error") return { taskId, status: "error", points: 0, message: "This check could not run. Your trainer has been told." };
  return { taskId, status: "fail", points: Math.round(t.points * (r.fraction ?? 0)), message: r.message ?? t.failMessage, ...metric };
}

const unavailable = (a: MockAssessment, message: string): Schemas["TaskResult"][] =>
  a.def.tasks.map((t) => ({ taskId: t.taskId ?? `t${t.ordinal}`, status: "error" as const, points: 0, message }));

/**
 * Runs every task's check against the attempt's lab machine. Students see the trainer's fail message, never the
 * check itself; an "error" (a broken check) is shown as a neutral note, not the student's fault. Synchronous:
 * for kinds whose checks need no kernel (presets seed with it). `grade` runs every kind.
 */
export function evaluate(a: MockAssessment, att: MockAttempt): Schemas["TaskResult"][] {
  const m = db.machines.get(att.sessionId);
  if (!m) return unavailable(a, "The lab is not available to check.");
  return a.def.tasks.map((t) => taskResult(t, runCheck(m, t.check)));
}

/**
 * Grades an attempt. AI Notebook checks first run the saved notebook in a fresh kernel (`notebook-checks.ts`), so
 * this is async; other kinds give the same as `evaluate`.
 */
export async function grade(a: MockAssessment, att: MockAttempt): Promise<Schemas["TaskResult"][]> {
  const m = db.machines.get(att.sessionId);
  if (!m) return unavailable(a, "The lab is not available to check.");
  const outcomes = await runChecks(m, a.def.tasks.map((t) => t.check));
  return a.def.tasks.map((t, i) => taskResult(t, outcomes[i]));
}

/** Trainer "Test it in a lab": run all checks on the preview machine. The trainer sees why a check failed. */
export async function evaluateOn(sessionId: string, a: MockAssessment): Promise<Schemas["TaskResult"][]> {
  const m = db.machines.get(sessionId);
  if (!m) return a.def.tasks.map((t) => ({ taskId: t.taskId ?? `t${t.ordinal}`, status: "error" as const, points: 0, message: "No test lab" }));
  const outcomes = await runChecks(m, a.def.tasks.map((t) => t.check));
  return a.def.tasks.map((t, i) => {
    const r = outcomes[i];
    const detail = r.message ?? r.detail;
    return { taskId: t.taskId ?? `t${t.ordinal}`, status: r.status, points: r.status === "pass" ? t.points : Math.round(t.points * (r.fraction ?? 0)),
      ...(detail ? { message: detail } : {}), ...(r.metric ? { metric: r.metric } : {}) };
  });
}

/** Records the submission (graded with `tasks`, or now with `evaluate`) and stops the lab. */
export function submitAttempt(a: MockAssessment, att: MockAttempt, auto: boolean, tasks: Schemas["TaskResult"][] = evaluate(a, att)): Schemas["SubmissionResult"] {
  const score = tasks.reduce((n, t) => n + t.points, 0);
  const s0 = db.sessions.get(att.sessionId);
  const minutesUsed = s0 ? Math.min(a.def.timeLimitMin, Math.max(1, Math.round((mockNow() - s0.createdAt) / MIN))) : a.def.timeLimitMin;
  att.submission = { submissionId: nextId("sub"), submittedAt: mockIso(), auto, score, totalPoints: totalPoints(a.def), tasks, minutesUsed, timeLimitMin: a.def.timeLimitMin };
  a.myState = "graded";
  const s = db.sessions.get(att.sessionId);
  if (s) stopSession(s, auto ? "time_up" : "submitted");
  return att.submission;
}

/**
 * Grades and submits once: a submit while a grading run is going (the student's click racing the clock's
 * auto-submit) waits for the same run.
 */
export function gradeAndSubmit(a: MockAssessment, att: MockAttempt, auto: boolean): Promise<Schemas["SubmissionResult"]> {
  att.submitting ??= grade(a, att).then((tasks) => att.submission ?? submitAttempt(a, att, auto, tasks)).finally(() => { att.submitting = undefined; });
  return att.submitting;
}

export function studentState(a: MockAssessment): Schemas["StudentAssessmentState"] {
  const att = attemptFor(a.def.assessmentId);
  if (att && attemptInterrupted(att)) return "interrupted";
  return a.myState;
}

export function addAssessment(def: Schemas["AssessmentDef"]): MockAssessment {
  const a: MockAssessment = { setBy: "Arun Kumar", myState: "upcoming", def: { ...def, assessmentId: `asm-new-${++db.created}`, status: "draft" } };
  db.assessments.push(a);
  return a;
}

// ---------------------------------------------------------------- usage and trainer data

export function usage(): Schemas["LabUsage"] {
  const preset = getPreset();
  const full = preset === "weekly-limit-reached" || preset === "weekly-limit-reached-assessment-open";
  // Resets Monday 6:00 AM India time (00:30 UTC).
  const nextMonday = new Date(mockNow());
  nextMonday.setUTCHours(0, 30, 0, 0);
  nextMonday.setUTCDate(nextMonday.getUTCDate() + ((8 - nextMonday.getUTCDay()) % 7 || 7));
  return {
    weekly: { usedMin: full ? WEEKLY_PRACTICE_LIMIT_MIN : 78, limitMin: WEEKLY_PRACTICE_LIMIT_MIN, resetsAt: nextMonday.toISOString() },
    month: { practiceMin: 610, assessmentMin: 79 },
  };
}

export function weeklyLimitReached(): boolean {
  const u = usage().weekly;
  return u.usedMin >= u.limitMin;
}

export function liveRows(): Schemas["LiveRow"][] {
  const mine: Schemas["LiveRow"][] = liveSessions().map((s) => {
    const a = s.assessmentId ? findAssessment(s.assessmentId) : undefined;
    const att = s.assessmentId ? attemptFor(s.assessmentId) : undefined;
    const end = s.deadlineAt ?? s.expiresAt;
    return {
      studentId: ME.studentId, name: ME.name, sessionId: s.sessionId, kind: s.kind, mode: s.mode,
      ...(a ? { assessmentTitle: a.def.title, tasksTotal: a.def.tasks.length, tasksPassed: att?.lastCheck?.filter((t) => t.status === "pass").length ?? 0 } : {}),
      ...(att ? { attemptId: att.attemptId, attemptState: "in_progress" as const } : {}),
      state: sessionView(s).state, idleMin: 0, leftMin: Math.max(0, Math.round((end - mockNow()) / MIN)),
      beingViewed: [...db.spectateLinks.values()].some((l) => l.sessionId === s.sessionId),
    };
  });
  const vignesh = db.resolvedAttempts.get("att-vignesh");
  return [
    ...mine,
    ...classmateLiveRows().map((r) => (r.attemptId === "att-vignesh" && vignesh
      ? { ...r, sessionId: "sess-vignesh-2", attemptState: vignesh === "retry" ? "in_progress" as const : "graded" as const,
          state: vignesh === "retry" ? "running" as const : "stopped" as const, failReason: undefined, leftMin: vignesh === "retry" ? 60 : 0 }
      : r)),
  ];
}

/** Only an interrupted attempt (Vignesh's, "Lab server lost") can be resolved. */
export function resolveAttempt(attemptId: string, action: "retry" | "grade_last_check"): Schemas["Attempt"] | null {
  if (attemptId !== "att-vignesh" || db.resolvedAttempts.has(attemptId)) return null;
  db.resolvedAttempts.set(attemptId, action);
  return action === "retry"
    ? { attemptId, state: "in_progress", resolution: "retry", deadlineAt: mockIso(60 * MIN) }
    : { attemptId, state: "graded", resolution: "grade_last_check" };
}

export { db };
