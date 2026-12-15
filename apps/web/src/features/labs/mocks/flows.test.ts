/** The mock server follows the plan's flow rules, so screens built on it behave like the real thing. */
import { describe, expect, it } from "vitest";
import { LabsApiError } from "../api/client";
import { labsApi } from "../api/endpoints";
import { advanceMockClock, MIN, mockNow } from "./clock";
import { attemptFor, machineFor } from "./db";
import { draftAssessment } from "./fixtures";
import { HOME } from "./machine/machine";
import { setPreset } from "./presets";

const DEPLOY = "asm-deploy-web";
const key = () => crypto.randomUUID();
const WEB_WITH_PROBE = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: nginx
          image: nginx:1.27
          ports:
            - containerPort: 80
          readinessProbe:
            httpGet:
              path: /
              port: 80
`;
const codeOf = async (p: Promise<unknown>) => p.then(() => undefined, (e: LabsApiError) => e.code);

describe("practice (6.1a)", () => {
  it("launches and reaches running", async () => {
    const s = await labsApi.startPractice({ kind: "linux" }, key());
    expect(s.state).toBe("requested");
    expect(s.idleStopAfterMin).toBe(20);
    advanceMockClock(3000);
    const now = await labsApi.session(s.sessionId);
    expect(now.state).toBe("running");
    expect(now.canExtend).toBe(true);
  });

  it("reuses the session for the same idempotency key", async () => {
    const k = key();
    const a = await labsApi.startPractice({ kind: "linux" }, k);
    const b = await labsApi.startPractice({ kind: "linux" }, k);
    expect(b.sessionId).toBe(a.sessionId);
  });

  it("allows one lab at a time, and 'stop it and launch this one' replaces it", async () => {
    const first = await labsApi.startPractice({ kind: "linux" }, key());
    expect(await codeOf(labsApi.startPractice({ kind: "docker_k8s" }, key()))).toBe("PRACTICE_RUNNING");
    const second = await labsApi.startPractice({ kind: "docker_k8s", stopActive: true }, key());
    expect((await labsApi.session(first.sessionId)).state).toBe("stopped");
    expect((await labsApi.activeSessions()).map((s) => s.sessionId)).toEqual([second.sessionId]);
  });

  it("shows the queue position", async () => {
    setPreset("queue");
    const s = await labsApi.startPractice({ kind: "linux" }, key());
    advanceMockClock(1000);
    const q = await labsApi.session(s.sessionId);
    expect(q.state).toBe("queued");
    expect(q.queuePosition).toBe(3);
  });

  it("reports the weekly limit and the monthly display total separately", async () => {
    const u = await labsApi.usage();
    expect(u.weekly.limitMin).toBe(240);
    expect(u.month.practiceMin + u.month.assessmentMin).toBe(689);
  });
});

describe("assessments (6.4, 6.11)", () => {
  it("checks the student's real work: two passes and two fails, then full marks after fixing", async () => {
    await labsApi.startAssessment(DEPLOY, key());
    advanceMockClock(3000);
    const m = machineFor(attemptFor(DEPLOY)!.sessionId)!;
    expect(m.run("kubectl create deployment web --image=nginx:1.27").code).toBe(0);
    expect(m.run("kubectl scale deployment web --replicas=3").code).toBe(0);
    advanceMockClock(3000);
    const first = await labsApi.selfCheck(DEPLOY);
    expect(first.tasks.map((t) => t.status)).toEqual(["pass", "pass", "fail", "fail"]);
    expect(first.tasks[2].message).toBeTruthy();

    m.fs.write(`${HOME}/web.yaml`, WEB_WITH_PROBE, m.system.actor("priya"));
    expect(m.run("kubectl apply -f web.yaml", { cwd: HOME }).code).toBe(0);
    expect(m.run("kubectl expose deployment web --type=NodePort --port=80").code).toBe(0);
    advanceMockClock(3000);
    const second = await labsApi.selfCheck(DEPLOY);
    expect(second.tasks.map((t) => t.status)).toEqual(["pass", "pass", "pass", "pass"]);
    const result = await labsApi.submit(DEPLOY);
    expect(result.score).toBe(50);
    expect((await labsApi.assessment(DEPLOY)).state).toBe("graded");
  });

  it("starts in a fresh lab with no idle stop and no extend (rule 1)", async () => {
    const s = await labsApi.startAssessment(DEPLOY, key());
    expect(s.mode).toBe("assessment");
    expect(s.idleStopAfterMin).toBeNull();
    expect(s.canExtend).toBe(false);
  });

  it("caps the deadline at closesAt for late starters (rule 2)", async () => {
    setPreset("assessment-late-start");
    const a = await labsApi.assessment(DEPLOY);
    const s = await labsApi.startAssessment(DEPLOY, key());
    expect(Date.parse(s.deadlineAt!)).toBe(Date.parse(a.closesAt));
    expect(Date.parse(s.deadlineAt!) - mockNow()).toBeLessThanOrEqual(18 * MIN);
  });

  it("interrupts the attempt when the lab is lost (rule 3)", async () => {
    setPreset("host-lost-in-assessment");
    await labsApi.startAssessment(DEPLOY, key());
    advanceMockClock(13_000);
    expect((await labsApi.assessment(DEPLOY)).state).toBe("interrupted");
    expect(await codeOf(labsApi.submit(DEPLOY))).toBe("ATTEMPT_INTERRUPTED");
  });

  it("is never blocked by the weekly practice limit (rule 4)", async () => {
    setPreset("weekly-limit-reached-assessment-open");
    expect(await codeOf(labsApi.startPractice({ kind: "linux" }, key()))).toBe("QUOTA_EXHAUSTED");
    expect((await labsApi.startAssessment(DEPLOY, key())).mode).toBe("assessment");
  });

  it("lets the trainer move the deadline past closesAt (rule 5)", async () => {
    setPreset("assessment-late-start");
    const s = await labsApi.startAssessment(DEPLOY, key());
    const after = await labsApi.extendByTrainer(s.sessionId, 15, "Lab was slow");
    expect(Date.parse(after.deadlineAt!) - Date.parse(s.deadlineAt!)).toBe(15 * MIN);
    expect(Date.parse(after.deadlineAt!)).toBeGreaterThan(Date.parse((await labsApi.assessment(DEPLOY)).closesAt));
  });

  it("stops practice only after the student confirms", async () => {
    setPreset("practice-while-assessment-open");
    expect(await codeOf(labsApi.startAssessment(DEPLOY, key()))).toBe("PRACTICE_RUNNING");
    const s = await labsApi.startAssessment(DEPLOY, key(), true);
    expect((await labsApi.activeSessions()).map((x) => x.sessionId)).toEqual([s.sessionId]);
  });

  it("turns file transfer off in an assessment lab", async () => {
    const s = await labsApi.startAssessment(DEPLOY, key());
    expect(await codeOf(labsApi.changes(s.sessionId))).toBe("TRANSFER_DISABLED_IN_ASSESSMENT");
  });

  it("never sends drafts to students", async () => {
    const draft = await labsApi.createAssessment(draftAssessment().def);
    expect(draft.status).toBe("draft");
    expect((await labsApi.myAssessments()).map((a) => a.assessmentId)).not.toContain(draft.assessmentId);
  });
});

describe("readiness input (L34)", () => {
  it("includes graded lab assessments", async () => {
    const before = await labsApi.labReadinessInput("stu-priya");
    expect(before).toMatchObject({ gradedCount: 1, avgPct: 84, includedInReadiness: true });
    await labsApi.startAssessment(DEPLOY, key());
    await labsApi.submit(DEPLOY);   // nothing done in the lab: 0 / 50
    const after = await labsApi.labReadinessInput("stu-priya");
    expect(after.gradedCount).toBe(2);
    expect(after.avgPct).toBe(42);
  });
});

describe("trainer Lab board", () => {
  it("lists live rows with the attempt id needed to resolve an interruption", async () => {
    const vignesh = (await labsApi.live()).find((r) => r.name === "Vignesh A")!;
    expect(vignesh.attemptState).toBe("interrupted");
    const resolved = await labsApi.resolveAttempt(vignesh.attemptId!, { action: "retry" });
    expect(resolved).toMatchObject({ state: "in_progress", resolution: "retry" });
  });

  it("returns a read-only spectate link with an id to end it", async () => {
    const link = await labsApi.spectate("sess-karthik");
    expect(link.readOnly).toBe(true);
    await labsApi.endSpectate("sess-karthik", link.linkId);
  });

  it("lets the student answer a view request", async () => {
    const r = await labsApi.askToView("sess-karthik", "Can I see your YAML?");
    await labsApi.respondToViewRequest(r.requestId, false);
    expect((await labsApi.viewRequest("sess-karthik", r.requestId)).status).toBe("declined");
  });

  it("answers every read endpoint with contract-valid data", async () => {
    await Promise.all([
      labsApi.practiceEnvs(), labsApi.myAssessments(), labsApi.batches(), labsApi.trainerAssessments(),
      labsApi.assessmentDef(DEPLOY), labsApi.results(DEPLOY), labsApi.checkTemplates(), labsApi.labRequests("pending"),
      labsApi.batchUsage(), labsApi.myResult("asm-shell-basics"),
    ]);
  });
});
