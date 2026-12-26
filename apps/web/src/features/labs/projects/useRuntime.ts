import { useEffect, useRef, useState } from "react";
import { configure } from "./storage";
import type { Context } from "./services";
import {
  initial,
  online,
  inactive,
  runtime,
  periodKey,
  type Action,
  type Execution,
  type Result,
} from "./runtime";

export function useRuntime(ctx: Context, choice: string, fail: (e: unknown) => void) {
  const { config, owner, program } = ctx;
  const m = config.machines.find((m) => m.name === choice);
  const [session, setSession] = useState(() => initial(ctx.usage));
  const state = useRef(session);
  const abort = useRef<AbortController | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [result, setResult] = useState<Result>();
  const [requested, setRequested] = useState(false);
  const { policy } = config;
  useEffect(() => {
    if (!m || inactive(session.phase)) return;
    function tick() {
      const now = Date.now();
      const prev = state.current;
      const current = runtime.tick(prev, now, m!, policy);
      const period = periodKey(policy.period, now, program);
      if (period !== current.usage.period) current.usage = { period, cpu: 0, gpu: 0 };
      if (current.usage !== prev.usage) void configure(owner, "usage:" + period, current.usage).catch(fail);
      if (!online(current.phase)) abort.current?.abort();
      state.current = current;
      setSession(current);
    }
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [owner, m, session.phase, fail, policy, program]);
  useEffect(() => () => abort.current?.abort(), []);
  function act(action: Action) {
    if (action !== "activity" && action !== "run") abort.current?.abort();
    const now = Date.now();
    let prev = state.current;
    if (action === "activity" && (!online(prev.phase) || now - prev.last < 1000)) return;
    if (m && online(prev.phase) && action !== "activity") {
      prev = runtime.tick(prev, now, m, policy);
      void configure(owner, "usage:" + prev.usage.period, prev.usage).catch(fail);
    }
    const next = runtime.transition(prev, action, now, m);
    state.current = next;
    setSession(next);
  }
  async function execute(request: Execution) {
    if (!online(state.current.phase)) {
      fail(new Error("Choose a runtime and connect before running."));
      return;
    }
    if (abort.current) return;
    act("run");
    if (state.current.phase !== "Running") return;
    const controller = new AbortController();
    abort.current = controller;
    try {
      const response = await runtime.execute(request, controller.signal);
      if (controller.signal.aborted) return;
      setHistory((h) =>
        [new Date().toLocaleTimeString() + " · " + request.kind + " · " + response.duration + " ms", ...h].slice(
          0,
          60,
        ),
      );
      setResult(response);
      abort.current = null;
      act("finish");
      return response;
    } catch (e) {
      if (!controller.signal.aborted) {
        fail(e);
        act("interrupt");
      }
    } finally {
      abort.current = null;
    }
  }
  return {
    session,
    act,
    execute,
    history,
    result,
    m,
    policy,
    metrics: runtime.metrics(session, m),
    requested,
    request: () =>
      void configure(owner, "extraTime", { when: Date.now(), period: session.usage.period })
        .then(() => setRequested(true))
        .catch(fail),
  };
}
export type Engine = ReturnType<typeof useRuntime>;
