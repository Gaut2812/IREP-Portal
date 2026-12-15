/**
 * The mock reproduces the UI reference (docs/labs/LABS_UI_IMPLEMENTATION_PLAN.md): its people, numbers and
 * states, and the contract additions made for it.
 */
import { describe, expect, it } from "vitest";
import { LabsApiError } from "../api/client";
import { labsApi } from "../api/endpoints";
import { advanceMockClock } from "./clock";
import { attemptFor, machineFor } from "./db";
import { setPreset } from "./presets";

const DEPLOY = "asm-deploy-web";
const key = () => crypto.randomUUID();
const codeOf = async (p: Promise<unknown>) => p.then(() => undefined, (e: LabsApiError) => e.code);

describe("student pages (p2, p3, p7, p9)", () => {
  it("shows the reference's two practice labs, then AI Notebook and Cloud Lab, with tracks and the launch-page spec", async () => {
    const envs = await labsApi.practiceEnvs();
    expect(envs.map((e) => [e.title, e.minSemester, e.tracks])).toEqual([
      ["Linux Sandbox", 2, ["Software Engineering", "Cloud & DevOps"]],
      ["Docker & Kubernetes Lab", 5, ["Cloud & DevOps"]],
      ["AI Notebook", 2, ["AI & Data Science"]],
      ["Cloud Lab", 5, ["Cloud & DevOps"]],
    ]);
    expect(envs[0].spec).toMatchObject({ vcpu: 1, memMb: 512, diskLimitMb: 2048, sessionMaxMin: 120, idleStopAfterMin: 20 });
    // AI Notebook and Cloud plan §2 and §5.2: 2 vCPU · 4 GB with the SMS spam dataset; the cloud in ap-south-1.
    expect(envs[2].spec).toMatchObject({ vcpu: 2, memMb: 4096, kernel: "Python 3.12 · scikit-learn 1.6", datasets: [{ name: "sms-spam" }] });
    expect(envs[3].spec.cloud).toEqual({ provider: "emulator", region: "ap-south-1", services: ["S3", "IAM", "Lambda", "DynamoDB"] });
  });

  it("has this week's 78 of 240 min and a 689 min month", async () => {
    const u = await labsApi.usage();
    expect(u.weekly).toMatchObject({ usedMin: 78, limitMin: 240 });
    expect(u.month.practiceMin + u.month.assessmentMin).toBe(689);
  });

  it("lists the three assigned assessments in their reference states", async () => {
    const list = await labsApi.myAssessments();
    expect(list.map((a) => [a.title, a.state, a.tasks.length, a.totalPoints, a.timeLimitMin])).toEqual([
      ["Deploy and expose a web app", "open", 4, 50, 60],
      ["Users, groups and permissions", "upcoming", 5, 50, 45],   // p2: "5 tasks · 50 points"
      ["Shell scripting basics", "graded", 5, 50, 45],
    ]);
    expect(list[2]).toMatchObject({ score: 42, tasksPassed: 4, hasFeedback: true, batchName: "AI & DS · Sem 5 Batch", attemptsAllowed: 1 });
  });

  it("reports the server, queue wait and home size while launching", async () => {
    setPreset("queue");
    const s = await labsApi.startPractice({ kind: "linux" }, key());
    advanceMockClock(4000);
    const now = await labsApi.session(s.sessionId);
    expect(now).toMatchObject({ state: "queued", server: "Chennai-1", queueWaitedSec: 4 });
    expect(now.homeRestoreMb).toBeGreaterThanOrEqual(0);
  });

  it("gives a 35 of 50 result with minutes used, after real work in the lab", async () => {
    await labsApi.startAssessment(DEPLOY, key());
    const m = machineFor(attemptFor(DEPLOY)!.sessionId)!;
    advanceMockClock(3000);
    m.run("kubectl create deployment web --image=nginx:1.27 --replicas=3");
    m.run("kubectl expose deployment web --type=NodePort --port=80");
    advanceMockClock(46 * 60_000);
    const r = await labsApi.submit(DEPLOY);
    expect(r).toMatchObject({ score: 35, minutesUsed: 46, timeLimitMin: 60 });
    expect(r.tasks.map((t) => t.status)).toEqual(["pass", "pass", "pass", "fail"]);
    expect(r.tasks[3].message).toBe("No readinessProbe found on container nginx.");
  });

  it("adds the trainer's name and time to feedback", async () => {
    const r = await labsApi.myResult("asm-shell-basics");
    expect(r).toMatchObject({ feedbackBy: "Arun Kumar", minutesUsed: 38 });
    expect(r.feedbackAt).toBeTruthy();
  });
});

describe("mid-assessment (p8, p10)", () => {
  it("keeps the last check across reloads: 2 of 4 passed, 2 checks left, 38 min", async () => {
    setPreset("assessment-in-progress");
    const a = await labsApi.assessment(DEPLOY);
    expect(a.state).toBe("in_progress");
    expect(a.lastCheck?.map((t) => t.status)).toEqual(["pass", "pass", "fail", "not_checked"]);
    expect(a.lastCheck?.[2].message).toBe("no Service named web found");
    expect(a.selfChecksAllowed - a.selfChecksUsed).toBe(2);
    expect(Math.floor((Date.parse(a.deadlineAt!) - Date.parse(a.serverNow)) / 60_000)).toBe(38);
  });

  it("shows 24 live sessions: 18 in the assessment, 6 practising, 2 idle 15+ min", async () => {
    setPreset("assessment-in-progress");
    const rows = await labsApi.live();
    expect(rows).toHaveLength(24);
    expect(rows.filter((r) => r.mode === "assessment")).toHaveLength(18);
    expect(rows.filter((r) => r.mode === "practice")).toHaveLength(6);
    expect(rows.filter((r) => r.idleMin >= 15)).toHaveLength(2);
    expect(rows[0]).toMatchObject({ name: "Priya R", tasksPassed: 2, tasksTotal: 4, leftMin: 38 });
    expect(rows.find((r) => r.name === "Vignesh A")).toMatchObject({ attemptState: "interrupted", failReason: "host_lost" });
  });

  it("asks to view a practice lab, and views an assessment lab directly (decision 4)", async () => {
    const rows = await labsApi.live();
    const rahul = rows.find((r) => r.name === "Rahul P")!;
    expect(rahul.mode).toBe("practice");
    expect(await codeOf(labsApi.spectate(rahul.sessionId))).toBe("VIEW_REQUEST_NEEDED");
    expect((await labsApi.spectate(rows.find((r) => r.name === "Karthik V")!.sessionId)).readOnly).toBe(true);
  });
});

describe("trainer pages (p11–p14)", () => {
  it("summarises assessments from their results", async () => {
    const list = await labsApi.trainerAssessments();
    expect(list.map((a) => [a.title, a.status, a.submitted, a.total])).toEqual([
      ["Deploy and expose a web app", "open", 23, 30],
      ["Users, groups and permissions", "scheduled", 0, 30],
      ["Shell scripting basics", "closed", 28, 30],
    ]);
  });

  it("gives the reference's results once Priya submits ✓✓✓✕", async () => {
    await labsApi.startAssessment(DEPLOY, key());
    const m = machineFor(attemptFor(DEPLOY)!.sessionId)!;
    m.run("kubectl create deployment web --image=nginx:1.27 --replicas=3");
    m.run("kubectl expose deployment web --type=NodePort --port=80");
    advanceMockClock(3000);
    await labsApi.submit(DEPLOY);
    const r = await labsApi.results(DEPLOY);
    const done = r.byStudent.filter((s) => s.score !== undefined);
    expect(done).toHaveLength(24);
    expect(r.byStudent.filter((s) => s.auto)).toHaveLength(3);
    expect(r.byStudent.filter((s) => s.score === undefined)).toHaveLength(6);
    expect(r.byTask.map((t) => Math.round(t.passRate * 100))).toEqual([96, 88, 54, 38]);
    expect(r.byStudent.find((s) => s.name === "Karthik V")).toMatchObject({ score: 20, auto: true });
    expect(r.byStudent.find((s) => s.name === "Divya M")).toMatchObject({ score: 50 });
  });

  it("needs a reason to change a score, and records who gave feedback", async () => {
    await labsApi.startAssessment(DEPLOY, key());
    const sub = await labsApi.submit(DEPLOY);
    expect(await codeOf(labsApi.updateSubmission(sub.submissionId, { score: 30 }))).toBe("CONFLICT");
    const r = await labsApi.updateSubmission(sub.submissionId, { score: 30, reason: "Probe added after the deadline, agreed in class", feedback: "Look up readinessProbe." });
    expect(r).toMatchObject({ score: 30, overriddenBy: "Arun Kumar", trainerFeedback: "Look up readinessProbe.", feedbackBy: "Arun Kumar" });
    expect((await labsApi.myResult(DEPLOY)).score).toBe(30);
  });

  it("reminds students who have not started", async () => {
    await expect(labsApi.remind(DEPLOY, ["stu-yamini"])).resolves.toBeUndefined();
    expect(await codeOf(labsApi.remind(DEPLOY, ["stu-nobody"]))).toBe("NOT_FOUND");
  });

  it("has the three pending requests with their details, and this week's decisions", async () => {
    const pending = await labsApi.labRequests("pending");
    expect(pending.map((r) => [r.name, r.type])).toEqual([["Rahul P", "multi_node"], ["Sneha T", "extra_time"], ["Karthik V", "cyber_range"]]);
    expect(pending[0].meta).toMatchObject({ vcpu: 2, memGb: 5, durationMin: 90 });
    expect(pending[2].meta).toMatchObject({ rulesSigned: true, minor: true, parentCoSigned: true });
    const all = await labsApi.labRequests();
    expect(all.filter((r) => r.status === "approved")).toHaveLength(7);
    expect(all.filter((r) => r.status === "denied")).toHaveLength(1);
    const decided = await labsApi.decideLabRequest("req-sneha", { decision: "approve", extraMin: 120 });
    expect(decided).toMatchObject({ status: "approved", extraMin: 120 });
    expect(decided.decidedAt).toBeTruthy();
  });

  it("has the usage tiles, the 7-day chart and weekly time by student", async () => {
    const u = await labsApi.batchUsage();
    expect(u).toMatchObject({ monthHours: 412, failedLaunches: 4, peak: { count: 26 } });
    expect(Math.round((u.failedLaunches / u.launches) * 1000) / 10).toBe(0.6);
    expect(u.byStudent).toHaveLength(30);
    expect(Math.round((u.monthHours / u.byStudent.length) * 10) / 10).toBe(13.7);
    expect(new Date(u.peak.date).getUTCDay()).toBe(6);
    const sat = u.perDay.find((d) => d.date === u.peak.date)!;
    expect(sat.linuxHours + sat.dockerHours).toBe(46);
    const by = Object.fromEntries(u.byStudent.map((s) => [s.name, s]));
    expect(by["Sneha T"]).toMatchObject({ weeklyUsedMin: 240, requestOpen: true });
    expect(by["Rahul P"].weeklyUsedMin).toBe(205);
    expect(by["Priya R"].weeklyUsedMin).toBe(78);
    expect(by["Yamini L"].weeklyUsedMin).toBe(0);
  });
});

describe("contract additions", () => {
  it("reports maintenance on /status", async () => {
    expect(await labsApi.status()).toEqual({});
    setPreset("labs-unavailable");
    expect((await labsApi.status()).maintenance?.message).toBeTruthy();
  });

  it("lets a student ask for more time once", async () => {
    const r = await labsApi.createLabRequest({ type: "extra_time", reason: "Project deadline on Friday", extraMin: 120 });
    expect(r).toMatchObject({ status: "pending", extraMin: 120, meta: { weeklyUsedMin: 78, weeklyLimitMin: 240 } });
    expect((await labsApi.myLabRequests()).map((x) => x.requestId)).toContain(r.requestId);
    expect(await codeOf(labsApi.createLabRequest({ type: "extra_time", reason: "Again" }))).toBe("CONFLICT");
  });

  it("accepts notify-when-ready and keepalive for the student's own lab only", async () => {
    const s = await labsApi.startPractice({ kind: "linux" }, key());
    await expect(labsApi.notifyWhenReady(s.sessionId)).resolves.toBeUndefined();
    await expect(labsApi.keepAlive(s.sessionId)).resolves.toBeUndefined();
    expect(await codeOf(labsApi.keepAlive("sess-karthik"))).toBe("SESSION_NOT_FOUND");
  });

  it("keeps the trainer's note when the trainer stops a lab", async () => {
    const s = await labsApi.startPractice({ kind: "linux" }, key());
    advanceMockClock(3000);
    await labsApi.stopByTrainer(s.sessionId, "Class is over for today. Your files are saved.");
    const now = await labsApi.session(s.sessionId);
    expect(now).toMatchObject({ state: "stopped", endReason: "trainer_stop", endNote: "Class is over for today. Your files are saved." });
    expect(now.endedAt).toBeTruthy();
  });
});
