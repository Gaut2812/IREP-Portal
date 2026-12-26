"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { message } from "../model";
import { isLabOrigin, operate, type Grant } from "../workspaces";

type Reply = { id: number; ok: boolean; data?: unknown; error?: string; code?: string };
/** A refusal by the environment. The code tells the screen what to offer, for example "exists". */
export class LabError extends Error {
  constructor(text: string, public code?: string) {
    super(text);
  }
}
export const codeOf = (e: unknown) => (e instanceof LabError ? e.code : undefined);
export type Event = { ev: string; term?: string; job?: string; data?: string; code?: number; info?: Job };
export type Job = { id: string; name: string; kind: string; cmd: string; start: number; end?: number; code?: number; state: string };
export type Done = { code: number; out: string; err: string; cut: boolean; ms: number };
export type Stats = {
  at: number; cpu: number; cores: number; memory: number; memory_limit: number | null; ports: number[]; load: number[]; user: string; host: string;
  uptime?: number; disk_free: number; root_total?: number; root_free?: number;
  gpu?: { name: string; load: number; memory: number; total: number; temperature: number };
};
export type Item = { name: string; path: string; rel?: string; dir: boolean; size: number; time: number; mode: string; owner: string };

/** One WebSocket to the student's own environment. A new ticket is requested for every connection. */
export class Bridge {
  private socket?: WebSocket;
  private number = 0;
  private waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  private listeners = new Set<(e: Event) => void>();
  private retry?: ReturnType<typeof setTimeout>;
  private closed = false;
  private failures = 0;
  private pulse?: ReturnType<typeof setInterval>;
  private heard = 0;
  private online = () => {
    clearTimeout(this.retry);
    this.failures = 0;
    if (this.socket?.readyState !== WebSocket.OPEN) void this.open();
  };
  private offline = () => this.drop("Your computer is offline. The workspace goes on. This page connects again by itself.");
  /** Counts connections, so that screens read their state again after a reconnect. */
  epoch = 0;

  constructor(private grant: () => Promise<Grant>, private changed: (epoch: number, error: string, failures: number) => void) {
    addEventListener("online", this.online);
    addEventListener("offline", this.offline);
  }

  async open() {
    if (!navigator.onLine) return this.offline();
    try {
      const { origin, ticket } = await this.grant();
      if (this.closed || (this.socket && this.socket.readyState < WebSocket.CLOSING)) return;
      if (!isLabOrigin(origin, "b")) throw Error("Unexpected workspace address");
      const socket = new WebSocket(origin.replace("http", "ws") + "/ws", "irep." + ticket);
      this.socket = socket;
      this.heard = Date.now();
      socket.onmessage = (m) => {
        this.heard = Date.now();
        const row = JSON.parse(m.data) as Reply & Event;
        if (row.id !== undefined) {
          const call = this.waiting.get(row.id);
          this.waiting.delete(row.id);
          if (row.ok) call?.resolve(row.data as never);
          else call?.reject(new LabError(row.error ?? "The workspace did not answer.", typeof row.code === "string" ? row.code : undefined));
        } else if (row.ev === "ready") {
          this.failures = 0;
          this.watch(socket);
          this.changed(++this.epoch, "", 0);
        } else this.listeners.forEach((fn) => fn(row));
      };
      socket.onclose = () => socket === this.socket && this.lost("");
    } catch (e) {
      this.lost(message(e));
    }
  }
  /** A dead network does not close a socket for minutes. Ask every 3 seconds, and give up after 8 without any sign. */
  private watch(socket: WebSocket) {
    clearInterval(this.pulse);
    let last = Date.now();
    this.pulse = setInterval(() => {
      const now = Date.now();
      const slept = now - last > 10000; // A hidden tab or a sleeping computer. The silence proves nothing then.
      last = now;
      if (slept) this.heard = now;
      else if (now - this.heard > 8000) return this.drop("The workspace does not answer. Connecting again.");
      if (socket.readyState === WebSocket.OPEN) this.ask("ping").catch(() => {});
    }, 3000);
  }
  /** Without waiting for the browser to notice. */
  private drop(error: string) {
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
    this.lost(error);
  }
  private lost(error: string) {
    clearInterval(this.pulse);
    clearTimeout(this.retry);
    this.waiting.forEach((call) => call.reject(Error("The connection to the workspace was lost. Try again.")));
    this.waiting.clear();
    if (this.closed) return;
    this.changed(0, error, ++this.failures);
    if (!navigator.onLine) return; // The browser tells when the network is back.
    this.retry = setTimeout(() => void this.open(), Math.min(500 * 2 ** this.failures, 10000) * (0.8 + Math.random() * 0.4));
  }
  /** The student does not want to wait for the next attempt. */
  again() {
    this.online();
  }
  close() {
    this.closed = true;
    removeEventListener("online", this.online);
    removeEventListener("offline", this.offline);
    clearInterval(this.pulse);
    clearTimeout(this.retry);
    this.socket?.close();
  }
  ask<T = void>(op: string, args: object = {}): Promise<T> {
    if (this.socket?.readyState !== WebSocket.OPEN) return Promise.reject(Error("The workspace is not connected yet."));
    const id = ++this.number;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: never) => void, reject });
      this.socket!.send(JSON.stringify({ id, op, ...args }));
    });
  }
  /** Without waiting for an answer, for key presses. */
  tell(op: string, args: object) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ op, ...args }));
  }
  on(fn: (e: Event) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  /** Run a command and return its output, or throw what it printed. */
  async run(cmd: string, timeout = 30, more: object = {}) {
    const done = await this.ask<Done>("exec", { cmd, timeout, ...more });
    if (done.code) throw Error((done.err || done.out).trim().slice(-1500) || "Exit code " + done.code);
    return done.out;
  }
  async json<T>(cmd: string, timeout = 30): Promise<T> {
    const out = await this.run(cmd, timeout);
    return (out.trim() ? JSON.parse(out) : null) as T;
  }
}

export type Lab = {
  bridge: Bridge;
  /** 0 while disconnected. */
  epoch: number;
  stats?: Stats;
  /** Processor use in percent of what this workspace may use. */
  cpu: number;
  past: { cpu: number; memory: number; gpu: number }[];
  notify: (text: string) => void;
  setDirty: (key: string, dirty: boolean) => void;
};
export const LabContext = createContext<Lab | null>(null);
export function useLab() {
  const lab = useContext(LabContext);
  if (!lab) throw Error("Outside a lab");
  return lab;
}

/** Connect while a session is running. */
export function useBridge(project: string, session: string | undefined) {
  const [bridge, setBridge] = useState<Bridge>();
  const [epoch, setEpoch] = useState(0);
  const [error, setError] = useState("");
  const [failures, setFailures] = useState(0);
  useEffect(() => {
    if (!session) return;
    const link = new Bridge(
      () => operate<Grant>("bridge", project, { session }),
      (n, text, tries) => {
        setEpoch(n);
        setFailures(tries);
        setError(text);
      },
    );
    const timer = setTimeout(() => {
      setBridge(link);
      void link.open();
    }, 0);
    return () => {
      clearTimeout(timer);
      link.close();
      setEpoch(0);
      setBridge(undefined);
    };
  }, [project, session]);
  return { bridge, epoch, error, failures };
}

/** Resource figures every 3 seconds while the tab is visible. */
export function useStats(bridge: Bridge | undefined, epoch: number) {
  const [stats, setStats] = useState<Stats>();
  const [past, setPast] = useState<Lab["past"]>([]);
  const last = useRef<Stats>(undefined);
  useEffect(() => {
    if (!bridge || !epoch) return;
    let live = true;
    const read = async () => {
      if (document.visibilityState !== "visible") return;
      const now = await bridge.ask<Stats>("stats").catch(() => null);
      if (!live || !now) return;
      const old = last.current;
      last.current = now;
      setStats(now);
      if (old && now.at > old.at) {
        const cpu = Math.max(0, Math.min(100, ((now.cpu - old.cpu) / (now.at - old.at) / now.cores) * 100));
        const memory = now.memory_limit ? (now.memory / now.memory_limit) * 100 : 0;
        setPast((p) => [...p.slice(-59), { cpu, memory, gpu: now.gpu?.load ?? 0 }]);
      }
    };
    void read();
    const timer = setInterval(read, 3000);
    return () => {
      live = false;
      clearInterval(timer);
      last.current = undefined;
    };
  }, [bridge, epoch]);
  return { stats, past, cpu: past.at(-1)?.cpu ?? 0 };
}

/** Load something from the environment, again after a reconnect, and every `ms` if given. */
export function useLoad<T>(load: () => Promise<T>, key: string, ms = 0) {
  const { epoch } = useLab();
  const [state, setState] = useState<{ key: string; data?: T; error: string }>({ key, error: "" });
  const fn = useRef(load);
  useEffect(() => {
    fn.current = load;
  });
  const [turn, setTurn] = useState(0);
  const refresh = useCallback(() => setTurn((n) => n + 1), []);
  useEffect(() => {
    if (!epoch) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const next = async () => {
      if (document.visibilityState === "visible") {
        try {
          const data = await fn.current();
          if (live) setState({ key, data, error: "" });
        } catch (e) {
          if (live) setState((s) => ({ key, data: s.key === key ? s.data : undefined, error: message(e) }));
        }
      }
      if (live && ms) timer = setTimeout(next, ms);
    };
    void next();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [epoch, key, ms, turn]);
  const current = state.key === key;
  return { data: current ? state.data : undefined, error: current ? state.error : "", refresh };
}

/** An action started by a button: one at a time, errors shown in the lab's message bar. */
export function useAction() {
  const { notify } = useLab();
  const [busy, setBusy] = useState("");
  const act = useCallback(
    async (label: string, work: () => Promise<unknown>) => {
      setBusy(label);
      try {
        await work();
      } catch (e) {
        notify(message(e));
      } finally {
        setBusy("");
      }
    },
    [notify],
  );
  return { busy, act };
}
/** Quote a value for a shell command. Every value a student types goes through this. */
export const q = (value: string | number) => "'" + String(value).replaceAll("'", "'\\''") + "'";
