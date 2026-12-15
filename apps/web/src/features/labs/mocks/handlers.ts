/**
 * MSW handlers for every endpoint in contracts/labs.openapi.yaml.
 *
 * Every JSON answer goes through `ok(schema, data)`, which parses it with the client's zod schema first: a mock
 * that drifts from the contract fails at once (risk 4) instead of hiding the drift until the real API arrives.
 */
import { delay, http, HttpResponse, type HttpResponseResolver } from "msw";
import { z } from "zod";
import * as S from "../api/schemas";
import { LABS_API_BASE } from "../lib/env";
import { HOUR, MIN, mockIso, mockNow } from "./clock";
import { nextChaos } from "./chaos";
import { MockCluster } from "./machine/cluster";
import { normalize } from "./machine/fs";
import { editedInJupyterLab, HOME, type MockMachine } from "./machine/machine";
import { makeZip } from "./zip";
import {
  addAssessment, attemptFor, attemptInterrupted, createSession, db, ensurePresetState, findAssessment, grade, gradeAndSubmit,
  evaluateOn, kernelsMemoryMb, liveRows, liveSessions, machineFor, nextId, resetMachine, savedHome, resolveAttempt, sessionIsLive, sessionView, startAttempt, stopSession, studentState,
  usage, weeklyLimitReached, type MockSession,
} from "./db";
import { batchUsage, closedResultRows, deployResultRows } from "./batch";
import { BATCH_SIZE, BATCHES, CLASSMATES, checkTemplates, ME, type MockAssessment, notebookMemMb, practiceEnvs, toStudentView, totalPoints, TRAINER } from "./fixtures";
import { getPreset } from "./presets";
import { disposeMockKernel, type KernelContext, mockKernel, startMockKernel } from "./kernel/registry";
import { labKernelFiles } from "./kernel/lab-files";
import { PRICES } from "./machine/cloud";
import { mockRepoUrl, mockTracks, type MockTrack } from "./tracks";

/** Marker that exists only in the mock layer. `scripts/labs-bundle-check.mjs` fails a production build that contains it. */
export const MOCK_LAYER_SENTINEL = "irep-labs-mock-layer-v1";

const url = (p: string) => `${LABS_API_BASE}${p}`;
const headers = { "x-irep-mock": MOCK_LAYER_SENTINEL };

function ok<T extends z.ZodType>(schema: T, data: z.input<T>, status = 200) {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const msg = `Mock response does not match the labs contract: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`;
    console.error(msg);
    throw new Error(msg);
  }
  return HttpResponse.json(parsed.data as never, { status, headers });
}

function fail(status: number, code: S.ErrorCode, message: string, extra: { retryAfterSec?: number; activeSessionId?: string } = {}) {
  return HttpResponse.json(S.ErrorBody.parse({ error: { code, message, ...extra } }), { status, headers });
}

const none = (status = 204) => new HttpResponse(null, { status, headers });

/** Fresh state per preset, then latency; in bad-network mode some requests drop. Returns a response to send instead. */
async function prepare(): Promise<Response | undefined> {
  ensurePresetState();
  const chaos = nextChaos();
  if (chaos.delayMs) await delay(chaos.delayMs);
  else await delay(getPreset() === "slow-network" ? 400 : undefined);   // undefined: realistic in the browser, none in Node
  return chaos.drop ? HttpResponse.error() : undefined;
}

/** Wraps every resolver. */
function h<P extends Record<string, string> = Record<string, never>>(
  fn: (info: { request: Request; params: P }) => Response | Promise<Response>,
): HttpResponseResolver<P> {
  return async (info) => {
    const early = await prepare();
    if (early) return early;
    return fn({ request: info.request, params: info.params });
  };
}

function mySession(id: string): MockSession | undefined {
  return db.sessions.get(id);
}
const noSession = () => fail(404, "SESSION_NOT_FOUND", "This lab session does not exist or has ended.");
const notNotebook = () => fail(409, "CONFLICT", "This lab has no notebook kernel.");
type KP = { kernelId: string };

function kernelCommand(params: { sessionId: string; kernelId: string }, command: "restart" | "interrupt"): Response {
  if (!mySession(params.sessionId)) return noSession();
  if (!db.kernels.get(params.sessionId)?.has(params.kernelId)) return notFound("The kernel");
  const k = mockKernel(params.kernelId);
  if (command === "restart") void k?.restart();
  else k?.interrupt();
  return none(202);
}

/** The mock kernel's view of the lab machine (Pyodide copies these files in, and cells' files back out). */
function kernelContext(sessionId: string, kernelId: string, notebookPath: string): KernelContext | undefined {
  const m = machineFor(sessionId);
  if (!m) return undefined;
  return {
    ...labKernelFiles(m, notebookPath),
    memory: { limitMb: notebookMemMb, otherMb: () => m.memoryMb() + kernelsMemoryMb(sessionId, kernelId) },
    onDied: (reason) => {
      const list = db.kernelDeaths.get(sessionId) ?? [];
      list.push({ kernelId, reason });
      db.kernelDeaths.set(sessionId, list);
    },
  };
}

function cloudOnly(sessionId: string, fn: (s: MockSession) => Response): Response {
  const s = mySession(sessionId);
  if (!s) return noSession();
  if (s.kind !== "cloud") return fail(409, "CONFLICT", "This lab has no cloud.");
  return fn(s);
}
const notFound = (what: string) => fail(404, "NOT_FOUND", `${what} was not found.`);
/**
 * "Open in JupyterLab" in mocks: a small page in a Blob URL, since there is no JupyterLab behind the mock lab. The
 * real link (jupyterhub adapter) opens the lab's own JupyterLab with a one-time token.
 */
function mockJupyterLabPage(path: string): string {
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const html = `<!doctype html><meta charset="utf-8"><title>JupyterLab (mock)</title><body style="font:16px system-ui;margin:3rem">`
    + `<h1>JupyterLab</h1><p>In a real lab, JupyterLab opens here with <code>${esc(path || "your home folder")}</code>.</p>`
    + `<p>The mock lab has no JupyterLab. Close this tab to go back to the notebook.</p></body>`;
  if (typeof URL.createObjectURL !== "function") return `https://lab.invalid/lab/tree/${encodeURIComponent(path)}`;
  return URL.createObjectURL(new Blob([html], { type: "text/html" }));
}

const transferOff = () => fail(403, "TRANSFER_DISABLED_IN_ASSESSMENT", "File transfer is off during assessments.");

/** Student-view fields that come from Priya's attempt. */
function attemptFields(att: ReturnType<typeof attemptFor>): Partial<S.AssessmentForStudent> {
  if (!att) return {};
  const sub = att.submission;
  return {
    selfChecksUsed: att.selfChecksUsed, sessionId: att.sessionId, deadlineAt: new Date(att.deadlineAt).toISOString(),
    ...(att.lastCheck ? { lastCheck: att.lastCheck } : {}),
    ...(sub ? {
      score: sub.score, submittedAt: sub.submittedAt, tasksPassed: sub.tasks.filter((t) => t.status === "pass").length,
      hasFeedback: !!sub.trainerFeedback,
    } : {}),
  };
}

/** Priya's row in a results table, from her attempt (or the fixture's graded result). */
function myResultRow(a: MockAssessment): S.StudentResultRow {
  const sub = attemptFor(a.def.assessmentId)?.submission;
  const ids = a.def.tasks.map((t) => t.taskId ?? `t${t.ordinal}`);
  if (sub) {
    return {
      studentId: ME.studentId, name: ME.name, state: "graded", submissionId: sub.submissionId, submittedAt: sub.submittedAt, auto: sub.auto,
      score: sub.score, tasks: sub.tasks, ...(sub.trainerFeedback ? { feedback: sub.trainerFeedback } : {}),
    };
  }
  if (a.graded) {
    const tasks = ids.map((taskId, i) => ({ taskId, status: a.graded!.passed[i] ? "pass" as const : "fail" as const, points: a.graded!.passed[i] ? a.def.tasks[i].points : 0 }));
    return { studentId: ME.studentId, name: ME.name, state: "graded", submissionId: `sub-${a.def.assessmentId}`, submittedAt: a.graded.submittedAt, auto: false, score: a.graded.score, tasks, feedback: a.graded.feedback };
  }
  return { studentId: ME.studentId, name: ME.name, state: studentState(a), tasks: ids.map((taskId) => ({ taskId, status: "not_checked" as const, points: 0 })) };
}

/** Every student's row for an assessment (Priya first). */
function resultRows(a: MockAssessment): S.StudentResultRow[] {
  const ids = a.def.tasks.map((t) => t.taskId ?? `t${t.ordinal}`);
  const points = a.def.tasks.map((t) => t.points);
  const others = a.def.assessmentId === "asm-deploy-web" ? deployResultRows(ids, points)
    : a.def.status === "closed" ? closedResultRows(ids, points)
      : CLASSMATES.map((p) => ({ ...p, state: "upcoming" as const, tasks: ids.map((taskId) => ({ taskId, status: "not_checked" as const, points: 0 })) }));
  return [myResultRow(a), ...others];
}

function liveRowSessionIds(): Set<string> {
  return new Set(liveRows().map((r) => r.sessionId));
}

/** A LabSession for a classmate's fixed live row (trainer actions on sessions that are not Priya's). */
function classmateSession(sessionId: string, addMin = 0): S.LabSession | undefined {
  const row = liveRows().find((r) => r.sessionId === sessionId);
  if (!row) return undefined;
  const end = mockIso((row.leftMin + addMin) * MIN);
  return {
    sessionId, kind: row.kind, mode: row.mode, state: row.state, idleStopAfterMin: row.mode === "assessment" ? null : 20,
    canExtend: false, terminals: [{ terminalId: "term-1", name: "Terminal 1" }], expiresAt: end,
    ...(row.mode === "assessment" ? { deadlineAt: end, attemptId: row.attemptId } : {}), serverNow: mockIso(),
  };
}

const MAX_EDIT_BYTES = 1024 * 1024;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_BATCH_BYTES = 100 * 1024 * 1024;
const MAX_BATCH_FILES = 2000;
const HOME_LIMIT_BYTES = 2 * 1024 * 1024 * 1024;

const bytes = (s: string) => new TextEncoder().encode(s).length;
const qp = (request: Request, name: string) => new URL(request.url).searchParams.get(name) ?? "";
const kindParam = (request: Request): S.LabKind => S.LabKind.catch("linux").parse(qp(request, "kind"));
/** Notebooks may be 10 MB; other files edited in the lab 1 MB (plan AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §4.2). */
const MAX_NOTEBOOK_BYTES = 10 * 1024 * 1024;
const editLimit = (path: string) => (path.endsWith(".ipynb") ? MAX_NOTEBOOK_BYTES : MAX_EDIT_BYTES);
const joinRel = (dir: string, name: string) => (dir ? `${dir.replace(/\/$/, "")}/${name}` : name);
/** Strip characters a file name must not carry (separators, control characters). */
const safeName = (n: string) => n.replace(/[\\\u0000-\u001f]/g, "_").replace(/^\.\.$/, "_");
const overQuota = (m: MockMachine, add: number) => m.fs.usage(HOME) + add > HOME_LIMIT_BYTES;

/** A path relative to the home folder, resolved; null when it escapes the home folder (uploads and downloads stay under ~/). */
function homePath(rel: string): string | null {
  const abs = normalize(HOME, rel || ".", HOME);
  return abs === HOME || abs.startsWith(`${HOME}/`) ? abs : null;
}

function keepBothName(m: MockMachine, path: string): string {
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  const [stem, ext] = dot > slash + 1 ? [path.slice(0, dot), path.slice(dot)] : [path, ""];
  let i = 2;
  while (m.fs.exists(`${stem} (${i})${ext}`)) i += 1;
  return `${stem} (${i})${ext}`;
}

function zipBytes(m: MockMachine, dir: string): Uint8Array {
  const entries = m.fs.descendants(dir).sort().map((abs) => {
    const n = m.fs.stat(abs)!;
    const rel = abs.slice(dir.length + 1);
    return n.type === "dir" ? { path: `${rel}/`, content: "" } : { path: rel, content: n.content };
  });
  return makeZip(entries);
}

function zip(m: MockMachine, dir: string, filename: string) {
  return new HttpResponse(zipBytes(m, dir), { status: 200, headers: { ...headers, "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${filename}"` } });
}

function toBase64(data: Uint8Array): string {
  let s = "";
  for (const b of data) s += String.fromCharCode(b);
  return btoa(s);
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

type SP = { sessionId: string };
type AP = { assessmentId: string };
type TP = { slug: string };

/** A track as the student sees it: summary plus their enrolment (project tracks, REAL_WORLD_LABS_SPEC.md F4). */
function trackSummary(t: MockTrack): S.TrackSummary {
  const e = db.trackEnrolments.get(t.summary.slug);
  return { ...t.summary, locked: e ? false : t.summary.locked, lockReason: e ? null : t.summary.lockReason,
    enrolment: e ? { state: e.state, completedMilestones: 0 } : null };
}
const findTrack = (slug: string) => mockTracks().find((t) => t.summary.slug === slug);

export const handlers = [
  // ---------------------------------------------------------------- student: practice
  http.get(url("/me/practice-envs"), h(() => {
    const preset = getPreset();
    const active = liveSessions().filter((s) => s.mode === "practice");
    return ok(z.array(S.PracticeEnv), practiceEnvs().map((e) => ({
      ...e,
      ...(preset === "not-entitled" && e.kind === "docker_k8s" ? { locked: true, lockMessage: "Unlocks in Semester 5." } : {}),
      ...(preset === "practice-outside-lab-hours" ? { availableHours: { from: "06:00", to: "23:00" } } : {}),
      ...(active.find((s) => s.kind === e.kind) ? { activeSessionId: active.find((s) => s.kind === e.kind)!.sessionId } : {}),
    })));
  })),

  http.get(url("/me/lab-usage"), h(() => ok(S.LabUsage, usage()))),

  http.get(url("/status"), h(() => ok(S.LabsStatus, getPreset() === "labs-unavailable"
    ? { maintenance: { until: new Date(Math.ceil((mockNow() + HOUR) / HOUR) * HOUR).toISOString(), message: "Planned upgrade of the lab servers." } }
    : {}))),

  http.get(url("/me/lab-requests"), h(() => ok(z.array(S.LabRequest), db.labRequests.filter((r) => r.studentId === ME.studentId)))),

  http.post(url("/me/lab-requests"), h(async ({ request }) => {
    const body = S.NewLabRequest.parse(await request.json());
    if (db.labRequests.some((r) => r.studentId === ME.studentId && r.type === body.type && r.status === "pending")) {
      return fail(409, "CONFLICT", "You already have a request waiting for your trainer.");
    }
    const u = usage().weekly;
    const r: S.LabRequest = {
      requestId: nextId("req"), studentId: ME.studentId, name: ME.name, type: body.type, detail: body.reason, status: "pending", createdAt: mockIso(),
      ...(body.extraMin ? { extraMin: body.extraMin } : {}),
      ...(body.type === "extra_time" ? { meta: { weeklyUsedMin: u.usedMin, weeklyLimitMin: u.limitMin } } : {}),
    };
    db.labRequests.unshift(r);
    return ok(S.LabRequest, r, 201);
  })),

  http.post(url("/lab-sessions"), h(async ({ request }) => {
    const key = request.headers.get("Idempotency-Key");
    if (!key) return fail(400, "CONFLICT", "Idempotency-Key header is required.");
    const known = db.idempotency.get(key);
    if (known) return ok(S.LabSession, sessionView(db.sessions.get(known)!), 202);

    const body = (await request.json()) as { kind: S.LabKind; stopActive?: boolean };
    const preset = getPreset();
    if (preset === "labs-unavailable") return fail(503, "LABS_UNAVAILABLE", "Labs are down for maintenance until 6:00 PM.", { retryAfterSec: 600 });
    if (preset === "practice-outside-lab-hours") return fail(503, "LABS_UNAVAILABLE", "Labs at your college are open 6 AM – 11 PM.");
    if (preset === "rate-limited") return fail(429, "RATE_LIMITED", "Too many launches. Try again in a moment.", { retryAfterSec: 30 });
    if (preset === "not-entitled" && body.kind === "docker_k8s") return fail(403, "NOT_ENTITLED", "Docker & Kubernetes unlocks in Semester 5.");
    if (preset === "quota-exhausted" || weeklyLimitReached()) return fail(403, "QUOTA_EXHAUSTED", "You have used this week's practice time. Ask your trainer for more time.");

    const running = liveSessions()[0];
    if (running) {
      if (!body.stopActive) return fail(409, "PRACTICE_RUNNING", "You already have a lab running.", { activeSessionId: running.sessionId });
      stopSession(running, "user_stop");
    }
    const s = createSession({ kind: body.kind, mode: "practice" });
    db.idempotency.set(key, s.sessionId);
    return ok(S.LabSession, sessionView(s), 202);
  })),

  http.get(url("/lab-sessions/active"), h(() => ok(z.array(S.LabSession), liveSessions().map(sessionView)))),

  http.get(url("/lab-sessions/:sessionId"), h<SP>(({ params }) => {
    const s = mySession(params.sessionId);
    return s ? ok(S.LabSession, sessionView(s)) : noSession();
  })),

  http.delete(url("/lab-sessions/:sessionId"), h<SP>(({ params }) => {
    const s = mySession(params.sessionId);
    if (!s) return noSession();
    stopSession(s, "user_stop");
    return ok(S.LabSession, sessionView(s), 202);
  })),

  http.post(url("/lab-sessions/:sessionId/notify-when-ready"), h<SP>(({ params }) => (mySession(params.sessionId) ? none() : noSession()))),
  http.post(url("/lab-sessions/:sessionId/keepalive"), h<SP>(({ params }) => {
    const s = mySession(params.sessionId);
    if (!s) return noSession();
    s.idle = undefined;                     // "I'm here": the idle stop is called off
    return none();
  })),

  http.post(url("/lab-sessions/:sessionId/extend"), h<SP>(({ params }) => {
    const s = mySession(params.sessionId);
    if (!s) return noSession();
    if (s.mode !== "practice" || s.extended || !sessionIsLive(s)) return fail(409, "CONFLICT", "This lab cannot be extended.");
    s.extended = true;
    s.expiresAt += 30 * MIN;
    return ok(S.LabSession, sessionView(s));
  })),

  http.post(url("/lab-sessions/:sessionId/reset"), h<SP>(({ params }) => {
    const s = mySession(params.sessionId);
    if (!s) return noSession();
    if (s.mode !== "practice") return fail(409, "CONFLICT", "Reset is only for practice labs.");
    resetMachine(s.sessionId);
    return none(202);
  })),

  http.post(url("/lab-sessions/:sessionId/terminals"), h<SP>(async ({ params, request }) => {
    const s = mySession(params.sessionId);
    if (!s || !sessionIsLive(s)) return noSession();
    const body = (await request.json().catch(() => ({}))) as { name?: string; terminalId?: string };
    let terminalId = body.terminalId;
    if (terminalId) {
      if (!s.terminals.some((t) => t.terminalId === terminalId)) return fail(404, "NOT_FOUND", "No such terminal.");
    } else {
      terminalId = nextId("term");
      s.terminals.push({ terminalId, name: body.name ?? `Terminal ${s.terminals.length + 1}` });
    }
    return ok(S.TerminalGrant, { terminalId, adapter: "agent", wsUrl: `mock://lab-sessions/${s.sessionId}/terminals/${terminalId}`, ticket: "mock-ticket", expiresIn: 60 });
  })),

  http.delete(url("/lab-sessions/:sessionId/terminals/:terminalId"), h<SP & { terminalId: string }>(({ params }) => {
    const s = mySession(params.sessionId);
    if (!s) return noSession();
    s.terminals = s.terminals.filter((t) => t.terminalId !== params.terminalId);
    return none();
  })),

  http.get(url("/lab-sessions/:sessionId/tree"), h<SP>(({ params, request }) => {
    const m = machineFor(params.sessionId);
    if (!m) return noSession();
    const dir = homePath(qp(request, "path"));
    if (!dir || !m.fs.isDir(dir)) return notFound("The folder");
    const entries = m.fs.list(dir).map((name) => {
      const n = m.fs.stat(`${dir}/${name}`)!;
      return { name, type: n.type, sizeBytes: n.type === "file" ? bytes(n.content) : 0, mtime: new Date(n.mtime).toISOString() };
    }).sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1));
    return ok(S.Tree, { entries });
  })),

  http.get(url("/lab-sessions/:sessionId/files"), h<SP>(({ params, request }) => {
    const m = machineFor(params.sessionId);
    if (!m) return noSession();
    const path = homePath(qp(request, "path"));
    const n = path ? m.fs.stat(path) : undefined;
    if (!n || n.type !== "file") return notFound("The file");
    if (bytes(n.content) > editLimit(path!)) return fail(413, "FILE_TOO_LARGE", path!.endsWith(".ipynb") ? "This notebook is over 10 MB. Clear some outputs, or download it." : "This file is over 1 MB. Download it instead.");
    return new HttpResponse(n.content, { headers: { ...headers, "Content-Type": "text/plain" } });
  })),

  http.put(url("/lab-sessions/:sessionId/files"), h<SP>(async ({ params, request }) => {
    const m = machineFor(params.sessionId);
    if (!m) return noSession();
    const path = homePath(qp(request, "path"));
    if (!path) return notFound("The folder");
    const text = await request.text();
    if (bytes(text) > editLimit(path)) return fail(413, "FILE_TOO_LARGE", path.endsWith(".ipynb") ? "Notebooks can be at most 10 MB. Clear some outputs." : "Files edited here can be at most 1 MB.");
    const ifMatch = qp(request, "ifMatch");
    // notebook-file-changed: JupyterLab saved the notebook first (once), so this save is refused
    if (getPreset() === "notebook-file-changed" && ifMatch && path.endsWith(".ipynb") && !db.jupyterLabEdited.has(path)) {
      const before = m.fs.stat(path);
      if (before?.type === "file") { db.jupyterLabEdited.add(path); m.fs.write(path, editedInJupyterLab(before.content), m.system.actor(m.user)); }
    }
    const current = m.fs.stat(path);
    if (ifMatch && current?.type === "file" && (await sha256(current.content)) !== ifMatch) {
      return fail(409, "CONFLICT", "This file changed since you opened it, for example in JupyterLab.");
    }
    if (getPreset() === "home-quota-full" || overQuota(m, bytes(text))) return fail(507, "HOME_QUOTA_FULL", "Your home folder is full (2 GB).");
    try { m.fs.write(path, text, m.system.actor(m.user)); } catch { return notFound("The folder"); }
    return none();
  })),

  http.post(url("/lab-sessions/:sessionId/upload"), h<SP>(async ({ params, request }) => {
    const s = mySession(params.sessionId);
    const m = machineFor(params.sessionId);
    if (!s || !m) return noSession();
    if (s.mode === "assessment") return transferOff();
    const preset = getPreset();
    const file = (await request.formData()).get("file");
    if (!(file instanceof File)) return fail(409, "CONFLICT", "No file was sent.");
    if (preset === "upload-too-large" || file.size > MAX_UPLOAD_BYTES) return fail(413, "FILE_TOO_LARGE", "Files can be at most 10 MB.");
    if (preset === "home-quota-full" || overQuota(m, file.size)) return fail(507, "HOME_QUOTA_FULL", "Your home folder is full (2 GB).");
    const path = homePath(joinRel(qp(request, "path"), safeName(file.name)));
    if (!path) return notFound("The folder");
    if (preset === "upload-name-clash" || m.fs.exists(path)) return fail(409, "CONFLICT", `${file.name} already exists.`);
    try { m.fs.write(path, await file.text(), m.system.actor(m.user)); } catch { return notFound("The folder"); }
    return none();
  })),

  http.post(url("/lab-sessions/:sessionId/upload-batch"), h<SP>(async ({ params, request }) => {
    const s = mySession(params.sessionId);
    const m = machineFor(params.sessionId);
    if (!s || !m) return noSession();
    if (s.mode === "assessment") return transferOff();
    const preset = getPreset();
    const form = await request.formData();
    const parts = form.getAll("files").filter((p): p is File => p instanceof File);
    const total = parts.reduce((n, f) => n + f.size, 0);
    if (preset === "upload-too-large" || total > MAX_BATCH_BYTES || parts.length > MAX_BATCH_FILES) return fail(413, "FILE_TOO_LARGE", "A folder upload can be at most 100 MB and 2,000 files.");
    if (preset === "home-quota-full" || overQuota(m, total)) return fail(507, "HOME_QUOTA_FULL", "Your home folder is full (2 GB).");
    const onClash = String(form.get("onClash") ?? "skip");
    const actor = m.system.actor(m.user);
    let saved = 0;
    const skipped: z.infer<typeof S.UploadBatchResult>["skipped"] = [];
    for (const part of parts) {
      const rel = joinRel(qp(request, "path"), part.name.split("/").map(safeName).join("/"));
      const path = homePath(rel);
      if (!path) { skipped.push({ path: part.name, reason: "outside_home" }); continue; }
      if (part.size > MAX_UPLOAD_BYTES) { skipped.push({ path: rel, reason: "too_large" }); continue; }
      let target = path;
      if (m.fs.exists(path) || preset === "upload-name-clash") {
        if (onClash === "skip") { skipped.push({ path: rel, reason: "clash" }); continue; }
        if (onClash === "keep_both") target = keepBothName(m, path);
      }
      const dir = target.slice(0, target.lastIndexOf("/"));
      try {
        if (!m.fs.exists(dir)) m.fs.mkdir(dir, actor, { parents: true });
        m.fs.write(target, await part.text(), actor);
        saved += 1;
      } catch { skipped.push({ path: rel, reason: "outside_home" }); }
    }
    return ok(S.UploadBatchResult, { saved, skipped });
  })),

  http.get(url("/lab-sessions/:sessionId/download"), h<SP>(({ params }) => {
    const s = mySession(params.sessionId);
    const m = machineFor(params.sessionId);
    if (!s || !m) return noSession();
    return s.mode === "assessment" ? transferOff() : zip(m, HOME, "home.zip");
  })),

  http.get(url("/lab-sessions/:sessionId/download-folder"), h<SP>(({ params, request }) => {
    const s = mySession(params.sessionId);
    const m = machineFor(params.sessionId);
    if (!s || !m) return noSession();
    if (s.mode === "assessment") return transferOff();
    const dir = homePath(qp(request, "path"));
    if (!dir || !m.fs.isDir(dir)) return notFound("The folder");
    return zip(m, dir, `${dir === HOME ? "home" : dir.slice(dir.lastIndexOf("/") + 1)}.zip`);
  })),

  http.get(url("/lab-sessions/:sessionId/download-file"), h<SP>(({ params, request }) => {
    const s = mySession(params.sessionId);
    const m = machineFor(params.sessionId);
    if (!s || !m) return noSession();
    if (s.mode === "assessment") return transferOff();
    const path = homePath(qp(request, "path"));
    const n = path ? m.fs.stat(path) : undefined;
    if (!n || n.type !== "file") return notFound("The file");
    return new HttpResponse(n.content, { headers: { ...headers, "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${path!.slice(path!.lastIndexOf("/") + 1)}"` } });
  })),

  http.post(url("/lab-sessions/:sessionId/download-links"), h<SP>(async ({ params, request }) => {
    const s = mySession(params.sessionId);
    const m = machineFor(params.sessionId);
    if (!s || !m) return noSession();
    if (s.mode === "assessment") return transferOff();
    const body = (await request.json()) as { kind: "file" | "folder" | "home"; path?: string };
    const path = body.kind === "home" ? HOME : homePath(body.path ?? "");
    const n = path ? m.fs.stat(path) : undefined;
    if (!n || (body.kind === "file") !== (n.type === "file")) return notFound(body.kind === "file" ? "The file" : "The folder");
    const data = n.type === "file" ? new TextEncoder().encode(n.content) : zipBytes(m, path!);
    return ok(S.DownloadLink, { url: `data:${n.type === "file" ? "application/octet-stream" : "application/zip"};base64,${toBase64(data)}`, expiresAt: mockIso(60_000) });
  })),

  http.get(url("/lab-sessions/:sessionId/changes"), h<SP>(async ({ params, request }) => {
    const s = mySession(params.sessionId);
    const m = machineFor(params.sessionId);
    if (!s || !m) return noSession();
    if (s.mode === "assessment") return transferOff();
    const since = qp(request, "since");
    const files = [];
    for (const f of m.homeFiles()) {
      if (f.type !== "file" || (since && f.mtime <= Date.parse(since))) continue;
      files.push({ path: f.path, sizeBytes: bytes(f.content), mtime: new Date(f.mtime).toISOString(), sha256: await sha256(f.content) });
    }
    return ok(S.Changes, { files });
  })),

  http.get(url("/me/home-folder/download"), h(({ request }) => zip(savedHome(kindParam(request)), HOME, "home.zip"))),
  http.post(url("/me/home-folder/download-links"), h(async ({ request }) => {
    const { kind } = (await request.json()) as { kind: S.LabKind };
    return ok(S.DownloadLink, { url: `data:application/zip;base64,${toBase64(zipBytes(savedHome(kind), HOME))}`, expiresAt: mockIso(60_000) });
  })),

  http.get(url("/lab-sessions/:sessionId/cluster"), h<SP>(({ params, request }) => {
    const m = machineFor(params.sessionId);
    if (!m) return noSession();
    if (!m.cluster) return fail(409, "CONFLICT", "This lab has no Kubernetes cluster.");
    return ok(S.Cluster, m.cluster.toApi(qp(request, "namespace") || undefined));
  })),

  http.post(url("/lab-sessions/:sessionId/yaml/validate"), h<SP>(async ({ params, request }) => {
    if (!machineFor(params.sessionId)) return noSession();
    const { yaml } = (await request.json()) as { yaml: string };
    const errors = new MockCluster().validate(yaml);
    return ok(S.YamlValidation, { ok: errors.length === 0, errors });
  })),

  http.get(url("/lab-sessions/:sessionId/logs"), h<SP>(({ params, request }) => {
    const m = machineFor(params.sessionId);
    if (!m) return noSession();
    const pod = qp(request, "pod");
    const found = m.cluster?.allPods().find((p) => p.name === pod);
    if (!found) return notFound("The pod");
    const tail = Number(qp(request, "tail") || 200);
    return ok(S.Logs, { lines: (found.ready ? m.podLogs(found.name) : []).slice(-tail) });
  })),

  // ---------------------------------------------------------------- student: AI Notebook (plan AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §4.2)
  http.post(url("/lab-sessions/:sessionId/kernels"), h<SP>(async ({ params, request }) => {
    const s = mySession(params.sessionId);
    if (!s || !sessionIsLive(s)) return noSession();
    if (s.kind !== "ai_notebook") return notNotebook();
    const body = (await request.json().catch(() => ({}))) as { kernelId?: string; notebookPath?: string };
    const kernels = db.kernels.get(s.sessionId) ?? new Set<string>();
    let kernelId = body.kernelId;
    if (kernelId) {
      if (!kernels.has(kernelId)) return notFound("The kernel");
    } else {
      kernelId = nextId("kernel");
      kernels.add(kernelId);
      db.kernels.set(s.sessionId, kernels);
      startMockKernel(kernelId, kernelContext(s.sessionId, kernelId, body.notebookPath ?? ""));
    }
    return ok(S.KernelGrant, { kernelId, adapter: "agent", wsUrl: `mock://lab-sessions/${s.sessionId}/kernels/${kernelId}`, ticket: "mock-ticket", expiresIn: 60 });
  })),
  http.delete(url("/lab-sessions/:sessionId/kernels/:kernelId"), h<SP & KP>(({ params }) => {
    if (!mySession(params.sessionId)) return noSession();
    if (db.kernels.get(params.sessionId)?.delete(params.kernelId)) disposeMockKernel(params.kernelId);
    return none();
  })),
  http.post(url("/lab-sessions/:sessionId/kernels/:kernelId/restart"), h<SP & KP>(({ params }) => kernelCommand(params, "restart"))),
  http.post(url("/lab-sessions/:sessionId/kernels/:kernelId/interrupt"), h<SP & KP>(({ params }) => kernelCommand(params, "interrupt"))),
  http.get(url("/lab-sessions/:sessionId/variables"), h<SP>(async ({ params, request }) => {
    const s = mySession(params.sessionId);
    if (!s) return noSession();
    const kernelId = qp(request, "kernelId");
    if (!db.kernels.get(s.sessionId)?.has(kernelId)) return notFound("The kernel");
    return ok(z.array(S.NotebookVariable), await mockKernel(kernelId)?.variables() ?? []);
  })),
  http.get(url("/lab-sessions/:sessionId/datasets"), h<SP>(({ params }) => {
    const s = mySession(params.sessionId);
    const m = machineFor(params.sessionId);
    if (!s || !m) return noSession();
    if (s.kind !== "ai_notebook") return ok(z.array(S.Dataset), []);
    return ok(z.array(S.Dataset), m.fs.list("/datasets").map((name) => {
      const files = m.fs.list(`/datasets/${name}`).map((f) => ({ name: f, sizeBytes: bytes(m.fs.stat(`/datasets/${name}/${f}`)!.content) }));
      // The mock keeps a small sample; the size shown is the real dataset's (as in the practice card).
      return { name, path: `/datasets/${name}`, files, sizeMb: 0.5, readOnly: true as const };
    }));
  })),

  http.post(url("/lab-sessions/:sessionId/jupyterlab-link"), h<SP>(async ({ params, request }) => {
    const s = mySession(params.sessionId);
    if (!s || !sessionIsLive(s)) return noSession();
    if (s.kind !== "ai_notebook") return notNotebook();
    if (s.mode === "assessment") return transferOff();
    const body = (await request.json().catch(() => ({}))) as { path?: string };
    return ok(S.JupyterLabLink, { url: mockJupyterLabPage(body.path ?? ""), expiresIn: 60 });
  })),

  // ---------------------------------------------------------------- student: Cloud (plan §4.3; the mock cloud arrives in step C1)
  http.get(url("/lab-sessions/:sessionId/cloud/resources"), h<SP>(({ params }) => cloudOnly(params.sessionId, () => ok(z.array(S.CloudResource), machineFor(params.sessionId)?.cloud?.resources() ?? [])))),
  http.get(url("/lab-sessions/:sessionId/cloud/credentials"), h<SP>(({ params }) => cloudOnly(params.sessionId, () => ok(S.CloudCredentials, {
    accessKeyId: "AKIAIREPLAB000000000", secretAccessKey: "irep-lab-only-secret-key-0000000000000000", region: "ap-south-1",
    endpointUrl: "http://localhost:4566", consoleNote: "These keys work only inside this lab.",
  })))),
  http.get(url("/lab-sessions/:sessionId/cloud/cost"), h<SP>(({ params }) => cloudOnly(params.sessionId, () => {
    const cloud = machineFor(params.sessionId)?.cloud;
    return ok(S.CloudCost, cloud ? cloud.cost() : { monthlyInr: 0, lines: [], priceDate: PRICES.date });
  }))),
  // Reset cloud (practice): every cloud resource goes; the home folder (and its terraform.tfstate) stays, so the
  // next plan creates them again, as Terraform's refresh would find them gone.
  http.post(url("/lab-sessions/:sessionId/cloud/reset"), h<SP>(({ params }) => cloudOnly(params.sessionId, (s) => {
    if (s.mode !== "practice") return fail(409, "CONFLICT", "The cloud can be reset only in practice.");
    machineFor(params.sessionId)?.cloud?.reset();
    return none(202);
  }))),

  // ---------------------------------------------------------------- student: assessments
  http.get(url("/me/assessments"), h(() => ok(z.array(S.AssessmentForStudent), db.assessments
    .filter((a) => a.def.status !== "draft")
    .map((a) => {
      const att = attemptFor(a.def.assessmentId);
      return toStudentView(a, {
        state: studentState(a),
        ...attemptFields(att),
      });
    })))),

  // ---------------------------------------------------------------- student: project tracks
  http.get(url("/tracks"), h(() => ok(z.array(S.TrackSummary), mockTracks().map(trackSummary)))),

  http.get(url("/tracks/:slug"), h<TP>(({ params }) => {
    const t = findTrack(params.slug);
    if (!t) return notFound("The track");
    const e = db.trackEnrolments.get(t.summary.slug);
    return ok(S.TrackDetail, {
      ...trackSummary(t), briefMd: t.briefMd, repoUrl: e?.repoUrl ?? null,
      milestoneList: t.milestones.map((ms) => ({ ...ms, state: e && ms.ordinal === 1 ? ("available" as const) : ("locked" as const), bestScore: null })),
    });
  })),

  http.post(url("/tracks/:slug/enrol"), h<TP>(({ params }) => {
    const t = findTrack(params.slug);
    if (!t) return notFound("The track");
    const existing = db.trackEnrolments.get(t.summary.slug);
    if (existing) return ok(S.TrackEnrolment, existing);
    if (t.summary.locked) return fail(409, "TRACK_LOCKED", t.summary.lockReason ?? "This track is locked.");
    const startedAt = mockIso(0);
    // The API answers `provisioning` while the outbox forks the starter repo; the mock forge is instant.
    db.trackEnrolments.set(t.summary.slug, { enrolmentId: nextId("tre"), trackSlug: t.summary.slug, state: "active", repoUrl: mockRepoUrl(t.summary.slug), startedAt });
    return ok(S.TrackEnrolment, { ...db.trackEnrolments.get(t.summary.slug)!, state: "provisioning", repoUrl: null }, 201);
  })),

  http.get(url("/assessments/:assessmentId"), h<AP>(({ params }) => {
    const a = findAssessment(params.assessmentId);
    if (!a || a.def.status === "draft") return notFound("The assessment");
    const att = attemptFor(a.def.assessmentId);
    return ok(S.AssessmentForStudent, toStudentView(a, {
      state: studentState(a),
      ...attemptFields(att),
    }));
  })),

  http.post(url("/assessments/:assessmentId/start"), h<AP>(async ({ params, request }) => {
    const key = request.headers.get("Idempotency-Key");
    if (!key) return fail(400, "CONFLICT", "Idempotency-Key header is required.");
    const known = db.idempotency.get(key);
    if (known) return ok(S.LabSession, sessionView(db.sessions.get(known)!), 202);

    const a = findAssessment(params.assessmentId);
    if (!a || a.def.status === "draft") return notFound("The assessment");
    const state = studentState(a);
    if (state === "graded" || state === "submitted") return fail(409, "ALREADY_SUBMITTED", "You have already submitted this assessment.");
    if (state === "interrupted") return fail(409, "ATTEMPT_INTERRUPTED", "Your trainer will give you a retry or grade your last check.");
    if (Date.parse(a.def.opensAt) > mockNow()) return fail(409, "ASSESSMENT_NOT_OPEN", "This assessment is not open yet.");
    if (Date.parse(a.def.closesAt) <= mockNow() || state === "missed") return fail(409, "ASSESSMENT_CLOSED", "This assessment has closed.");
    if (getPreset() === "labs-unavailable") return fail(503, "LABS_UNAVAILABLE", "Labs are down for maintenance until 6:00 PM.", { retryAfterSec: 600 });

    const att = attemptFor(a.def.assessmentId);
    const existing = att && db.sessions.get(att.sessionId);
    if (existing && sessionIsLive(existing)) return ok(S.LabSession, sessionView(existing), 202);   // Continue

    // The weekly practice limit never blocks an assessment (6.11 rule 4).
    const body = (await request.json().catch(() => ({}))) as { stopActive?: boolean };
    const practice = liveSessions().find((s) => s.mode === "practice");
    if (practice) {
      if (!body.stopActive) return fail(409, "PRACTICE_RUNNING", "Your practice lab will stop. Your home folder is saved.", { activeSessionId: practice.sessionId });
      stopSession(practice, "user_stop");
    }
    const s = startAttempt(a);
    db.idempotency.set(key, s.sessionId);
    return ok(S.LabSession, sessionView(s), 202);
  })),

  http.post(url("/assessments/:assessmentId/self-check"), h<AP>(async ({ params }) => {
    const a = findAssessment(params.assessmentId);
    if (!a) return notFound("The assessment");
    const att = attemptFor(a.def.assessmentId);
    if (!att) return fail(409, "CONFLICT", "Start the assessment first.");
    if (attemptInterrupted(att)) return fail(409, "ATTEMPT_INTERRUPTED", "Your lab stopped because of a server problem. This won't count against you.");
    if (att.submission) return fail(409, "ALREADY_SUBMITTED", "You have already submitted this assessment.");
    if (att.selfChecksUsed >= a.def.selfChecksAllowed) return fail(429, "SELF_CHECKS_EXHAUSTED", "You have used all your checks.");
    if (att.checking || att.submitting) return fail(409, "CONFLICT", "A check is already running.");
    att.selfChecksUsed += 1;
    att.checking = true;
    try {
      const tasks = await grade(a, att);   // AI Notebook: the saved notebook runs in a fresh kernel first
      if (att.submission) return fail(409, "ALREADY_SUBMITTED", "You have already submitted this assessment.");
      att.lastCheck = tasks;
    } finally {
      att.checking = false;
    }
    return ok(S.SelfCheckResult, { tasks: att.lastCheck, selfChecksUsed: att.selfChecksUsed });
  })),

  http.post(url("/assessments/:assessmentId/submit"), h<AP>(async ({ params }) => {
    const a = findAssessment(params.assessmentId);
    if (!a) return notFound("The assessment");
    const att = attemptFor(a.def.assessmentId);
    if (!att) return fail(409, "CONFLICT", "Start the assessment first.");
    if (attemptInterrupted(att)) return fail(409, "ATTEMPT_INTERRUPTED", "Your lab stopped because of a server problem. This won't count against you.");
    if (att.submission) return fail(409, "ALREADY_SUBMITTED", "You have already submitted this assessment.");
    return ok(S.SubmissionResult, await gradeAndSubmit(a, att, false));
  })),

  http.get(url("/assessments/:assessmentId/my-result"), h<AP>(({ params }) => {
    const a = findAssessment(params.assessmentId);
    if (!a) return notFound("The assessment");
    const att = attemptFor(a.def.assessmentId);
    if (att?.submission) return ok(S.SubmissionResult, att.submission);
    if (a.graded) {
      const graded = a.graded;
      const per = a.def.tasks.map((t, i) => {
        const pass = graded.passed[i];
        return { taskId: t.taskId ?? `t${t.ordinal}`, status: pass ? "pass" as const : "fail" as const, points: pass ? t.points : 2, ...(pass ? {} : { message: t.failMessage }) };
      });
      return ok(S.SubmissionResult, {
        submissionId: `sub-${a.def.assessmentId}`, submittedAt: graded.submittedAt, auto: false, score: graded.score, totalPoints: totalPoints(a.def), tasks: per,
        minutesUsed: 38, timeLimitMin: a.def.timeLimitMin,
        trainerFeedback: graded.feedback, feedbackBy: TRAINER.name, feedbackAt: new Date(Date.parse(graded.submittedAt) + 5 * HOUR).toISOString(),
      });
    }
    return notFound("A result");
  })),

  http.post(url("/view-requests/:requestId/respond"), h<{ requestId: string }>(async ({ params, request }) => {
    const r = db.viewRequests.get(params.requestId);
    if (!r || r.status || mockNow() - r.createdAt > 60_000) return fail(409, "CONFLICT", "This request has already ended.");
    r.status = ((await request.json()) as { accept: boolean }).accept ? "accepted" : "declined";
    return none();
  })),

  // ---------------------------------------------------------------- readiness (L34)
  http.get(url("/students/:studentId/lab-readiness-input"), h<{ studentId: string }>(({ params }) => {
    if (params.studentId === ME.studentId) {
      const graded = db.assessments.map((a) => {
        const sub = attemptFor(a.def.assessmentId)?.submission;
        if (sub) return (sub.score / sub.totalPoints) * 100;
        return a.graded ? (a.graded.score / totalPoints(a.def)) * 100 : null;
      }).filter((x): x is number => x !== null);
      return ok(S.LabReadinessInput, {
        studentId: ME.studentId, gradedCount: graded.length, includedInReadiness: true,
        avgPct: graded.length ? Math.round((graded.reduce((n, x) => n + x, 0) / graded.length) * 10) / 10 : null,
      });
    }
    const i = CLASSMATES.findIndex((c) => c.studentId === params.studentId);
    if (i < 0) return notFound("The student");
    return ok(S.LabReadinessInput, { studentId: params.studentId, gradedCount: 1 + (i % 2), avgPct: 60 + i * 7, includedInReadiness: true });
  })),

  // ---------------------------------------------------------------- trainer: Lab board (screen 50)
  http.get(url("/trainer/batches"), h(() => ok(z.array(S.Batch), BATCHES))),
  http.get(url("/trainer/lab-board/live"), h(() => ok(z.array(S.LiveRow), liveRows()))),

  http.post(url("/lab-sessions/:sessionId/spectate-links"), h<SP>(({ params }) => {
    if (!liveRowSessionIds().has(params.sessionId)) return noSession();
    const preset = getPreset();
    if (preset === "spectate-readonly-failed") return fail(503, "SPECTATE_READONLY_UNAVAILABLE", "Live view unavailable: the lab could not confirm a read-only view.");
    if (preset === "trainer-view-request") return fail(409, "VIEW_REQUEST_NEEDED", "Outside class time. Ask the student to allow viewing.");
    // Decision 2026-12-12 (until the review of live viewing of minors): practice labs only through a view request.
    if (liveRows().find((r) => r.sessionId === params.sessionId)?.mode === "practice") {
      return fail(409, "VIEW_REQUEST_NEEDED", "This is a practice lab. Ask the student to allow viewing.");
    }
    const linkId = nextId("view");
    db.spectateLinks.set(linkId, { sessionId: params.sessionId });
    return ok(S.SpectateLink, { linkId, adapter: "agent", wsUrl: `mock://lab-sessions/${params.sessionId}/spectate/${linkId}`, ticket: "mock-ticket", expiresAt: mockIso(60 * MIN), readOnly: true });
  })),

  http.delete(url("/lab-sessions/:sessionId/spectate-links/:linkId"), h<SP & { linkId: string }>(({ params }) => {
    db.spectateLinks.delete(params.linkId);
    return none();
  })),

  http.post(url("/lab-sessions/:sessionId/view-requests"), h<SP>(({ params }) => {
    if (!liveRowSessionIds().has(params.sessionId)) return noSession();
    const requestId = nextId("vreq");
    db.viewRequests.set(requestId, { sessionId: params.sessionId, createdAt: mockNow() });
    return ok(S.ViewRequest, { requestId, status: "pending" });
  })),

  http.get(url("/lab-sessions/:sessionId/view-requests/:requestId"), h<SP & { requestId: string }>(({ params }) => {
    const r = db.viewRequests.get(params.requestId);
    if (!r || r.sessionId !== params.sessionId) return notFound("The view request");
    // Classmates in the mock batch are not real sessions: they "tap Allow" after 4 s, so the flow can be tried.
    if (!r.status && !mySession(r.sessionId) && mockNow() - r.createdAt >= 4000) r.status = "accepted";
    if (r.status === "accepted") {
      const linkId = `view-for-${params.requestId}`;
      db.spectateLinks.set(linkId, { sessionId: r.sessionId });
      return ok(S.ViewRequest, {
        requestId: params.requestId, status: "accepted", linkId,
        link: { linkId, adapter: "agent", wsUrl: `mock://lab-sessions/${r.sessionId}/spectate/${linkId}`, ticket: "mock-ticket", expiresAt: mockIso(60 * MIN), readOnly: true },
      });
    }
    const status = r.status ?? (mockNow() - r.createdAt > 60_000 ? "expired" : "pending");
    return ok(S.ViewRequest, { requestId: params.requestId, status });
  })),

  http.post(url("/lab-sessions/:sessionId/message"), h<SP>(async ({ params, request }) => {
    if (!liveRowSessionIds().has(params.sessionId)) return noSession();
    const s = mySession(params.sessionId);
    if (s) s.trainerMessage = { from: TRAINER.name, text: ((await request.json()) as { text: string }).text, at: mockIso() };
    return none();
  })),

  http.post(url("/lab-sessions/:sessionId/extend-by-trainer"), h<SP>(async ({ params, request }) => {
    const { minutes } = (await request.json()) as { minutes: number };
    const s = mySession(params.sessionId);
    if (s && sessionIsLive(s)) {
      if (s.deadlineAt !== undefined) {
        s.deadlineAt += minutes * MIN;                      // may pass closesAt (6.11 rule 5)
        const att = s.assessmentId ? attemptFor(s.assessmentId) : undefined;
        if (att) att.deadlineAt = s.deadlineAt;
      }
      s.expiresAt += minutes * MIN;
      return ok(S.LabSession, sessionView(s));
    }
    const other = classmateSession(params.sessionId, minutes);
    return other ? ok(S.LabSession, other) : noSession();
  })),

  http.post(url("/lab-sessions/:sessionId/stop-by-trainer"), h<SP>(async ({ params, request }) => {
    if (!liveRowSessionIds().has(params.sessionId)) return noSession();
    const s = mySession(params.sessionId);
    const { note } = (await request.json().catch(() => ({}))) as { note?: string };
    if (s) stopSession(s, "trainer_stop", note);
    return none(202);
  })),

  http.post(url("/trainer/attempts/:attemptId/resolve"), h<{ attemptId: string }>(async ({ params, request }) => {
    const { action } = (await request.json()) as { action: "retry" | "grade_last_check" };
    const attempt = resolveAttempt(params.attemptId, action);
    return attempt ? ok(S.Attempt, attempt) : fail(409, "CONFLICT", "Only an interrupted attempt can be resolved.");
  })),

  http.post(url("/trainer/batches/:batchId/broadcast"), h<{ batchId: string }>(({ params }) =>
    BATCHES.some((b) => b.batchId === params.batchId) ? none() : notFound("The batch"))),

  http.get(url("/trainer/assessments"), h(() => ok(z.array(S.AssessmentSummary), db.assessments.map((a) => {
    const done = resultRows(a).filter((r) => r.score !== undefined);
    return {
      assessmentId: a.def.assessmentId, title: a.def.title, kind: a.def.kind, opensAt: a.def.opensAt, closesAt: a.def.closesAt,
      status: a.def.status, total: BATCH_SIZE, tasks: a.def.tasks.length, points: totalPoints(a.def), timeLimitMin: a.def.timeLimitMin,
      submitted: done.length,
      avgScore: done.length ? Math.round(done.reduce((n, r) => n + r.score!, 0) / done.length) : null,
    };
  })))),

  http.post(url("/trainer/assessments"), h(async ({ request }) => {
    const parsed = S.AssessmentDef.safeParse(await request.json());
    if (!parsed.success) return fail(409, "CONFLICT", "The assessment is not complete.");
    return ok(S.AssessmentDef, addAssessment(parsed.data).def);
  })),

  http.get(url("/trainer/assessments/:assessmentId"), h<AP>(({ params }) => {
    const a = findAssessment(params.assessmentId);
    return a ? ok(S.AssessmentDef, a.def) : notFound("The assessment");
  })),

  http.put(url("/trainer/assessments/:assessmentId"), h<AP>(async ({ params, request }) => {
    const a = findAssessment(params.assessmentId);
    if (!a) return notFound("The assessment");
    if (a.def.status === "open" || a.def.status === "closed") return fail(409, "CONFLICT", "Editing is locked once the assessment opens. Duplicate it to change it.");
    const parsed = S.AssessmentDef.safeParse(await request.json());
    if (!parsed.success) return fail(409, "CONFLICT", "The assessment is not complete.");
    a.def = { ...parsed.data, assessmentId: a.def.assessmentId, status: a.def.status, lastTestRunOk: false };
    return ok(S.AssessmentDef, a.def);
  })),

  http.post(url("/trainer/assessments/:assessmentId/test-run"), h<AP>(({ params }) => {
    const a = findAssessment(params.assessmentId);
    if (!a) return notFound("The assessment");
    const s = createSession({ kind: a.def.kind, mode: "preview", assessmentId: a.def.assessmentId, setupScript: a.def.setupScript });
    db.testRuns.set(a.def.assessmentId, s.sessionId);
    return ok(S.LabSession, sessionView(s), 202);
  })),

  http.post(url("/trainer/assessments/:assessmentId/test-run/checks"), h<AP>(async ({ params }) => {
    const a = findAssessment(params.assessmentId);
    if (!a) return notFound("The assessment");
    const sessionId = db.testRuns.get(a.def.assessmentId);
    if (!sessionId) return fail(409, "CONFLICT", "Start a test run first.");
    const tasks = await evaluateOn(sessionId, a);
    a.def.lastTestRunOk = tasks.every((t) => t.status === "pass");
    return ok(S.TestRunChecks, { tasks });
  })),

  http.post(url("/trainer/assessments/:assessmentId/publish"), h<AP>(({ params }) => {
    const a = findAssessment(params.assessmentId);
    if (!a) return notFound("The assessment");
    if (a.def.tasks.length === 0) return fail(409, "CONFLICT", "Add at least one task before publishing.");
    if (a.def.status === "draft") a.def.status = Date.parse(a.def.opensAt) <= mockNow() ? "open" : "scheduled";
    return ok(S.AssessmentDef, a.def);
  })),

  http.get(url("/trainer/assessments/:assessmentId/results"), h<AP>(({ params }) => {
    const a = findAssessment(params.assessmentId);
    if (!a) return notFound("The assessment");
    const byStudent = resultRows(a);
    const graded = byStudent.filter((r) => r.score !== undefined);
    const byTask = a.def.tasks.map((t) => {
      const id = t.taskId ?? `t${t.ordinal}`;
      const passes = graded.filter((r) => r.tasks.find((x) => x.taskId === id)?.status === "pass").length;
      return { taskId: id, passRate: graded.length ? passes / graded.length : 0 };
    });
    return ok(S.AssessmentResults, { byStudent, byTask });
  })),

  http.post(url("/trainer/assessments/:assessmentId/remind"), h<AP>(async ({ params, request }) => {
    const a = findAssessment(params.assessmentId);
    if (!a) return notFound("The assessment");
    const { studentIds } = (await request.json()) as { studentIds: string[] };
    const known = new Set([ME.studentId, ...CLASSMATES.map((c) => c.studentId)]);
    return studentIds.length && studentIds.every((id) => known.has(id)) ? none() : notFound("A student");
  })),

  http.post(url("/trainer/assessments/:assessmentId/retry"), h<AP>(({ params }) => (findAssessment(params.assessmentId) ? none() : notFound("The assessment")))),

  http.patch(url("/trainer/submissions/:submissionId"), h<{ submissionId: string }>(async ({ params, request }) => {
    const body = (await request.json()) as { score?: number; feedback?: string; reason?: string };
    const att = [...db.attempts.values()].find((x) => x.submission?.submissionId === params.submissionId);
    const base: S.SubmissionResult = att?.submission ?? {
      submissionId: params.submissionId, submittedAt: mockIso(-30 * MIN), auto: false, score: 40, totalPoints: 50, tasks: [],
    };
    if (body.score !== undefined && body.score !== base.score && !body.reason) return fail(409, "CONFLICT", "Give a reason for changing the score.");
    const next: S.SubmissionResult = {
      ...base,
      ...(body.feedback !== undefined ? { trainerFeedback: body.feedback, feedbackBy: TRAINER.name, feedbackAt: mockIso() } : {}),
      ...(body.score !== undefined && body.score !== base.score ? { score: body.score, overriddenBy: TRAINER.name } : {}),
    };
    if (att) att.submission = next;
    return ok(S.SubmissionResult, next);
  })),

  http.get(url("/trainer/submissions/:submissionId/files"), h<{ submissionId: string }>(({ params }) => {
    const att = [...db.attempts.values()].find((x) => x.submission?.submissionId === params.submissionId);
    const m = att ? machineFor(att.sessionId) : undefined;
    return m ? zip(m, HOME, "submission.zip") : notFound("The submission");
  })),
  http.get(url("/assessment-check-templates"), h(({ request }) => ok(z.array(S.CheckTemplate), checkTemplates(qp(request, "kind") ? kindParam(request) : undefined)))),

  http.get(url("/trainer/lab-sessions/:sessionId/notebook"), h<SP>(({ params, request }) => {
    const row = liveRows().find((r) => r.sessionId === params.sessionId);
    if (!row) return noSession();
    if (row.kind !== "ai_notebook") return notNotebook();
    // Same rule as the live view (decision 4): assessments at once, practice only after the student allows it.
    const allowed = row.mode !== "practice" || [...db.spectateLinks.values()].some((l) => l.sessionId === params.sessionId);
    if (!allowed) return fail(409, "VIEW_REQUEST_NEEDED", "This is a practice lab. Ask the student to allow viewing.");
    const m = machineFor(params.sessionId);
    const path = homePath(qp(request, "path"));
    const n = m && path ? m.fs.stat(path) : undefined;
    if (!n || n.type !== "file") return notFound("The notebook");
    const parsed = S.Notebook.safeParse((() => { try { return JSON.parse(n.content); } catch { return null; } })());
    return parsed.success ? ok(S.Notebook, parsed.data) : fail(409, "CONFLICT", "This file is not a notebook the lab can show.");
  })),

  http.get(url("/trainer/lab-requests"), h(({ request }) => {
    const status = new URL(request.url).searchParams.get("status");
    return ok(z.array(S.LabRequest), db.labRequests.filter((r) => !status || r.status === status));
  })),

  http.patch(url("/trainer/lab-requests/:requestId"), h<{ requestId: string }>(async ({ params, request }) => {
    const r = db.labRequests.find((x) => x.requestId === params.requestId);
    if (!r) return notFound("The request");
    if (r.status !== "pending") return fail(409, "CONFLICT", "This request was already decided.");
    const body = (await request.json()) as { decision: "approve" | "deny"; expiresAt?: string; extraMin?: number; note?: string };
    r.status = body.decision === "approve" ? "approved" : "denied";
    r.decidedAt = mockIso();
    if (body.extraMin !== undefined) r.extraMin = body.extraMin;
    if (body.expiresAt) r.expiresAt = body.expiresAt;
    if (body.note) r.note = body.note;
    return ok(S.LabRequest, r);
  })),

  http.get(url("/trainer/lab-board/usage"), h(() => {
    const open = new Set(db.labRequests.filter((r) => r.type === "extra_time" && r.status === "pending").map((r) => r.studentId));
    return ok(S.BatchUsage, batchUsage(usage().weekly.usedMin, { studentId: ME.studentId, name: ME.name }, open));
  })),
];
