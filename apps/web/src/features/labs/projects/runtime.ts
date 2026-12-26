import type { Machine, Policy } from "./model";

export type Phase =
  | "Disconnected"
  | "Requesting"
  | "Waiting in queue"
  | "Allocating"
  | "Starting"
  | "Connected"
  | "Running"
  | "Idle"
  | "Stopping"
  | "Stopped"
  | "Quota exhausted"
  | "Failed"
  | "Reconnecting";
export type Usage = { period: string; gpu: number; cpu: number };
export type Session = {
  phase: Phase;
  since: number;
  last: number;
  started: number;
  elapsed: number;
  usage: Usage;
  warning: string;
  position: number;
};
export type Metrics = { cpu: number; ram: number; gpu: number; memory: number };
export type Execution = {
  kind: "code" | "notebook" | "terminal" | "query" | "prompt" | "test";
  source: string;
  input?: string;
  files?: string[];
  database?: string;
};
export type Result = { text: string; error?: boolean; rows?: string[][]; duration: number; loss?: number[] };
export type RuntimeEvent =
  | { type: "execution.output" | "notebook.output"; executionId: string; cellId?: string; output: Result }
  | { type: "terminal.data"; terminalId: string; data: string }
  | { type: "runtime.status"; phase: Phase }
  | { type: "gpu.usage" | "resources.usage"; metrics: Metrics; usage: Usage }
  | { type: "queue.update"; position: number; etaSeconds?: number }
  | { type: "training.progress"; epoch: number; accuracy: number; loss: number };
export type Action =
  "connect" | "stop" | "disconnect" | "restart" | "cancel" | "run" | "interrupt" | "activity" | "finish";
export interface RuntimeService {
  readonly mode: string;
  transition(s: Session, action: Action, now: number, m?: Machine): Session;
  tick(s: Session, now: number, m: Machine, policy: Policy): Session;
  metrics(s: Session, m?: Machine): Metrics;
  execute(request: Execution, signal: AbortSignal): Promise<Result>;
}
export const online = (phase: Phase) => ["Connected", "Running", "Idle"].includes(phase);
export const inactive = (phase: Phase) => ["Stopped", "Disconnected", "Failed", "Quota exhausted"].includes(phase);
export function duration(seconds: number) {
  const t = Math.floor(Math.max(0, seconds));
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map((n) => String(n).padStart(2, "0")).join(":");
}
export function periodKey(period: string, now: number, program: string) {
  const d = new Date(now);
  if (period === "Course") return period + program;
  if (period === "Weekly") d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return [period, d.getFullYear(), d.getMonth(), period === "Monthly" ? 1 : d.getDate()].join("-");
}
export function initial(usage: Usage): Session {
  return { phase: "Disconnected", since: 0, started: 0, elapsed: 0, last: 0, usage, warning: "", position: 0 };
}
export const databases: Record<string, string[][]> = {
  employees: [
    ["id", "name", "team"],
    ["1", "Asha", "Analytics"],
    ["2", "Dev", "Platform"],
    ["3", "Mia", "Research"],
  ],
  ecommerce: [
    ["id", "item", "price"],
    ["1", "Notebook", "450"],
    ["2", "Pencil", "20"],
  ],
  students: [
    ["id", "name", "grade"],
    ["1", "Anya", "A"],
    ["2", "Nikhil", "B"],
  ],
  sales: [
    ["id", "region", "total"],
    ["1", "North", "2400"],
    ["2", "South", "3150"],
  ],
};
export class MockRuntimeAdapter implements RuntimeService {
  readonly mode = "Simulation";
  transition(s: Session, action: Action, now: number, m?: Machine): Session {
    if (action === "activity") return { ...s, last: now, phase: s.phase === "Idle" ? "Connected" : s.phase };
    if (action === "connect" || action === "restart") {
      if (!m || !m.seats)
        return { ...s, phase: "Failed", warning: "No capacity available. Choose another runtime." };
      return { ...initial(s.usage), phase: action === "restart" ? "Reconnecting" : "Requesting", since: now };
    }
    if (action === "stop") return { ...s, phase: "Stopping", since: now, position: 0, warning: "" };
    if (action === "disconnect" || action === "cancel") return initial(s.usage);
    return online(s.phase) ? { ...s, phase: action === "run" ? "Running" : "Connected", last: now } : s;
  }
  tick(s: Session, now: number, m: Machine, p: Policy): Session {
    const key = m.gpu ? "gpu" : "cpu";
    const age = (now - s.since) / 1000;
    if (s.phase === "Stopping") return { ...s, phase: "Stopped" };
    if (inactive(s.phase)) return s;
    if (s.usage[key] >= p[key] * 60)
      return { ...s, phase: "Quota exhausted", warning: "Allocation used. Switch runtime or request more time." };
    if (!online(s.phase)) {
      const delay = m.gpu ? 4 : 0;
      if (age < 1) return s;
      if (age < delay + 1) return { ...s, phase: "Waiting in queue", position: Math.ceil((delay + 1 - age) / 2) };
      if (age < delay + 2) return { ...s, phase: "Allocating", position: 0 };
      if (age < delay + 3) return { ...s, phase: "Starting", position: 0 };
      return { ...s, phase: "Connected", started: now, last: now, position: 0 };
    }
    const idle = (now - s.last) / 1000;
    const elapsed = Math.max(
      s.elapsed,
      Math.min((now - s.started) / 1000, p.session * 60, (s.last - s.started) / 1000 + p.idle * 60),
    );
    const used = Math.min(p[key] * 60, s.usage[key] + elapsed - s.elapsed);
    const left = p[key] * 60 - used;
    const next = { ...s, elapsed, usage: { ...s.usage, [key]: used } };
    if (left <= 0) return { ...next, phase: "Quota exhausted", warning: "Quota exhausted. Your files are safe." };
    if (idle >= p.idle * 60 || elapsed >= p.session * 60)
      return { ...next, phase: "Stopped", warning: "Session expired. Your files are safe." };
    const threshold = [1, 5, 15, 30].find((n) => left <= n * 60);
    const warning =
      idle >= Math.max(1, p.idle * 60 - Math.min(60, p.idle * 15))
        ? "Idle timeout approaching. Interact to keep working."
        : threshold
          ? key.toUpperCase() + " time remaining ≤ " + threshold + " min"
          : "";
    return { ...next, phase: idle > 60 && s.phase !== "Running" ? "Idle" : s.phase, warning };
  }
  metrics(s: Session, m?: Machine) {
    const load = online(s.phase) ? (s.phase === "Running" ? 72 : 12) + Math.floor(5 * Math.sin(s.elapsed / 4)) : 0;
    return {
      cpu: load,
      ram: ((m?.ram ?? 0) * load) / 145,
      gpu: m?.gpu ? load : 0,
      memory: ((m?.memory ?? 0) * load) / 125,
    };
  }
  async execute(r: Execution, signal: AbortSignal): Promise<Result> {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 650);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(new Error("Interrupted"));
        },
        { once: true },
      );
    });
    const result = (text: string, error = false) => ({ text: "Demo output · " + text, duration: 650, error });
    const src = r.source.trim();
    if (!src) return result("Enter code or a command first.", true);
    if (r.kind === "terminal") {
      const commands = new Map([
        ["help", "Commands: pwd, ls, whoami, clear, help"],
        ["pwd", "/workspace"],
        ["ls", r.files?.join("  ") ?? ""],
        ["whoami", "student"],
      ]);
      return result(commands.get(src) ?? "Unsupported demo command. Type help.", !commands.has(src));
    }
    if (r.kind === "query") {
      const table = /\bfrom\s+(?:public\.)?(\w+)/i.exec(src)?.[1]?.toLowerCase() ?? r.database;
      if (!/^select\b/i.test(src) || !table || !Object.hasOwn(databases, table))
        return result("Use SELECT with a listed demo table.", true);
      const rows = databases[table];
      return {
        ...result(rows.length - 1 + " sample rows · 0 affected · filters and joins are not executed"),
        rows,
      };
    }
    if (r.kind === "prompt")
      return result("Sample response • Highlight the key trend, then compare it with the baseline.");
    if (r.kind === "test") return result("Example verdict · 2 / 2 passed · no code evaluated");
    if (/\b(raise|throw)\b/.test(src)) return result("Example exception at line 1. Check your input.", true);
    if (r.kind === "notebook")
      return {
        ...result("Training complete · accuracy 93.4%"),
        loss: [0.92, 0.77, 0.53, 0.4, 0.24, 0.18, 0.11],
        rows: [
          ["Split", "Samples", "Accuracy"],
          ["Train", "800", "96%"],
          ["Validation", "200", "93.4%"],
        ],
      };
    return result("Build complete · exit 0\nHello, IREP" + (r.input ? "\nSample input: " + r.input : ""));
  }
}
export class RemoteRuntimeAdapter implements RuntimeService {
  readonly mode = "Remote runtime unavailable";
  transition(s: Session): Session {
    return { ...s, phase: "Failed", warning: this.mode };
  }
  tick(s: Session) {
    return this.transition(s);
  }
  metrics() {
    return { cpu: 0, ram: 0, gpu: 0, memory: 0 };
  }
  async execute(): Promise<Result> {
    throw new Error(this.mode);
  }
}
export const runtime: RuntimeService = new MockRuntimeAdapter();
