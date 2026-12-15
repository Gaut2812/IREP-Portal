/**
 * The trainer's batch as the UI reference shows it (Lab board pages 10–14): 30 students, 24 labs running,
 * results for "Deploy and expose a web app", weekly usage and three access requests. Priya's own rows come
 * from her real mock session and attempt; everyone else is fixed data.
 *
 * Where the reference's numbers disagree with each other, the visible chart or table wins and the summary
 * figures are computed from it (for example the results page's average).
 */
import type { components } from "../api/types.gen";
import { DAY, HOUR, MIN, mockIso, mockNow } from "./clock";
import { CLASSMATES, WEEKLY_PRACTICE_LIMIT_MIN } from "./fixtures";

type Schemas = components["schemas"];

const person = (name: string) => {
  const p = CLASSMATES.find((c) => c.name === name);
  if (!p) throw new Error(`no classmate ${name}`);
  return p;
};
const DEPLOY_TITLE = "Deploy and expose a web app";

// ---------------------------------------------------------------- live sessions (p10)

/** Everyone else's live rows: 17 more in the assessment, 6 practising. With Priya's attempt: 24 rows, 18 + 6. */
export function classmateLiveRows(): Schemas["LiveRow"][] {
  const asm = (name: string, i: number, passed: number, idleMin: number, leftMin: number): Schemas["LiveRow"] => ({
    ...person(name), sessionId: `sess-${person(name).studentId.slice(4)}`, kind: "docker_k8s", mode: "assessment",
    assessmentTitle: DEPLOY_TITLE, attemptId: `att-${person(name).studentId.slice(4)}`, attemptState: "in_progress",
    tasksPassed: passed, tasksTotal: 4, state: "running", idleMin, leftMin: leftMin - (i % 4),
  });
  const practice = (name: string, kind: Schemas["LabKind"], idleMin: number, leftMin: number): Schemas["LiveRow"] => ({
    ...person(name), sessionId: `sess-${person(name).studentId.slice(4)}`, kind, mode: "practice",
    state: idleMin >= 15 ? "idle" : "running", idleMin, leftMin,
  });
  const rows: Schemas["LiveRow"][] = [
    asm("Karthik V", 0, 1, 17, 35),
    {
      ...person("Divya M"), sessionId: "sess-divya", kind: "docker_k8s", mode: "assessment", assessmentTitle: DEPLOY_TITLE,
      attemptId: "att-divya", attemptState: "graded", tasksPassed: 4, tasksTotal: 4, score: 50, totalPoints: 50, state: "stopped", idleMin: 0, leftMin: 0,
    },
    practice("Rahul P", "linux", 2, 96),
    {
      ...person("Vignesh A"), sessionId: "sess-vignesh", kind: "docker_k8s", mode: "assessment", assessmentTitle: DEPLOY_TITLE,
      attemptId: "att-vignesh", attemptState: "interrupted", tasksPassed: 1, tasksTotal: 4, state: "failed", failReason: "host_lost", idleMin: 0, leftMin: 0,
    },
  ];
  ["Arjun S", "Kavya R", "Harish K", "Nithya B", "Surya M", "Deepa L", "Gokul N", "Janani P", "Manoj R", "Swetha K", "Pranav T", "Lakshmi V", "Ashwin J", "Bhavana S"]
    .forEach((name, i) => rows.push(asm(name, i + 1, (i * 3) % 5, i % 6, 30 + ((i * 7) % 25))));
  rows.push(practice("Dinesh K", "docker_k8s", 22, 64), practice("Revathi M", "linux", 4, 80), practice("Sanjay P", "docker_k8s", 1, 101),
    practice("Keerthana R", "linux", 9, 47), practice("Vishal G", "docker_k8s", 0, 115));
  return rows;
}

// ---------------------------------------------------------------- assessment results (p12)

/**
 * Classmates' results for "Deploy and expose a web app": 23 submitted and 6 not started. With Priya's
 * ✓✓✓✕ submission the batch reads 24 of 30 submitted, 3 auto-submitted, and pass rates 96 / 88 / 54 / 38 %.
 */
export function deployResultRows(taskIds: string[], points: number[]): Schemas["StudentResultRow"][] {
  const submittedNames = ["Divya M", "Arjun S", "Kavya R", "Harish K", "Nithya B", "Surya M", "Deepa L", "Gokul N", "Janani P", "Manoj R",
    "Swetha K", "Pranav T", "Lakshmi V", "Ashwin J", "Bhavana S", "Karthik V", "Dinesh K", "Revathi M", "Sanjay P", "Keerthana R",
    "Vishal G", "Anitha D", "Rahul P"];
  const notStarted = ["Yamini L", "Karan B", "Pooja N", "Hari S", "Sneha T", "Vignesh A"];
  const minutesBefore = (i: number) => (submittedNames.length - i) * 9 * MIN;
  const rows: Schemas["StudentResultRow"][] = submittedNames.map((name, i) => {
    const passes = [i !== 22, i < 20, i < 12, i < 9];
    const tasks = taskIds.map((taskId, j) => ({ taskId, status: passes[j] ? "pass" as const : "fail" as const, points: passes[j] ? points[j] : 0 }));
    return {
      ...person(name), state: "graded", submissionId: `sub-deploy-${person(name).studentId}`,
      submittedAt: new Date(mockNow() - minutesBefore(i)).toISOString(), auto: i === 15 || i === 19 || i === 21,
      score: tasks.reduce((n, t) => n + t.points, 0), tasks,
      ...(name === "Divya M" ? { feedback: "Clean and complete. Nice use of a YAML file for the probe." } : {}),
    };
  });
  for (const name of notStarted) {
    rows.push({ ...person(name), state: "open", tasks: taskIds.map((taskId) => ({ taskId, status: "not_checked" as const, points: 0 })) });
  }
  return rows;
}

/** A closed assessment's results: 28 of 30 submitted. */
export function closedResultRows(taskIds: string[], points: number[]): Schemas["StudentResultRow"][] {
  return CLASSMATES.map((p, i) => {
    if (i >= 27) return { ...p, state: "missed" as const, tasks: taskIds.map((taskId) => ({ taskId, status: "not_checked" as const, points: 0 })) };
    const tasks = taskIds.map((taskId, j) => {
      const pass = (i + j * 3) % 7 !== 0;
      return { taskId, status: pass ? "pass" as const : "fail" as const, points: pass ? points[j] : 0 };
    });
    return { ...p, state: "graded" as const, submissionId: `sub-closed-${p.studentId}`, submittedAt: mockIso(-13 * DAY + i * 5 * MIN), auto: i % 9 === 4, score: tasks.reduce((n, t) => n + t.points, 0), tasks };
  });
}

// ---------------------------------------------------------------- access requests (p13)

export function labRequests(): Schemas["LabRequest"][] {
  const decided = (n: number, status: "approved" | "denied", name: string, type: Schemas["LabRequest"]["type"], daysAgo: number): Schemas["LabRequest"] => ({
    requestId: `req-old-${n}`, ...person(name), type, status, detail: "Earlier request", createdAt: mockIso(-daysAgo * DAY - HOUR), decidedAt: mockIso(-daysAgo * DAY),
  });
  return [
    {
      requestId: "req-rahul", ...person("Rahul P"), type: "multi_node", status: "pending", createdAt: mockIso(-10 * MIN),
      detail: "I want to practise draining a node for the CKA exam.", meta: { vcpu: 2, memGb: 5, durationMin: 90 },
    },
    {
      requestId: "req-sneha", ...person("Sneha T"), type: "extra_time", status: "pending", createdAt: mockIso(-1 * HOUR),
      detail: "Weekly time used up. Need 2 more hours for my project.", extraMin: 120,
      meta: { weeklyUsedMin: WEEKLY_PRACTICE_LIMIT_MIN, weeklyLimitMin: WEEKLY_PRACTICE_LIMIT_MIN },
    },
    {
      requestId: "req-karthik", ...person("Karthik V"), type: "cyber_range", status: "pending", createdAt: mockIso(-1 * DAY),
      detail: "Saturday web security session.", meta: { rulesSigned: true, minor: true, parentCoSigned: true },
    },
    decided(1, "approved", "Arjun S", "extra_time", 1), decided(2, "approved", "Kavya R", "multi_node", 1),
    decided(3, "approved", "Harish K", "extra_time", 2), decided(4, "approved", "Nithya B", "cyber_range", 2),
    decided(5, "approved", "Surya M", "extra_time", 3), decided(6, "approved", "Deepa L", "extra_time", 3),
    decided(7, "approved", "Gokul N", "multi_node", 4), decided(8, "denied", "Janani P", "cyber_range", 4),
  ];
}

// ---------------------------------------------------------------- usage (p14)

/** Lab hours by day for the last 7 days (oldest first), split by kind; Saturday is the peak. */
const HOURS_BY_WEEKDAY: Record<number, [number, number]> = { 1: [6, 3], 2: [7, 4], 3: [5.5, 2.5], 4: [7.5, 4.5], 5: [6.5, 3.5], 6: [26, 20], 0: [4.5, 1.5] };

export function batchUsage(priyaWeeklyMin: number, priya: { studentId: string; name: string }, requestOpenFor: Set<string>): Schemas["BatchUsage"] {
  const weekly: Record<string, number> = { "Sneha T": 240, "Rahul P": 205, "Yamini L": 0 };
  const everyone = [priya, ...CLASSMATES];
  const byStudent = everyone.map((p, i) => {
    const used = p.studentId === priya.studentId ? priyaWeeklyMin : weekly[p.name] ?? 40 + ((i * 37) % 160);
    return {
      ...p, practiceMin: used === 0 ? 0 : 420 + ((i * 53) % 400), assessmentMin: used === 0 ? 0 : 60 + ((i * 11) % 60),
      weeklyUsedMin: used, weeklyLimitMin: WEEKLY_PRACTICE_LIMIT_MIN, requestOpen: requestOpenFor.has(p.studentId),
    };
  });
  const perDay = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(mockNow() - (6 - i) * DAY);
    const [linuxHours, dockerHours] = HOURS_BY_WEEKDAY[d.getUTCDay()];
    return { date: d.toISOString().slice(0, 10), linuxHours, dockerHours };
  });
  const sat = perDay.find((d) => new Date(d.date).getUTCDay() === 6)!;
  return { byStudent, perDay, failedLaunches: 4, launches: 667, monthHours: 412, peak: { count: 26, date: sat.date } };
}
