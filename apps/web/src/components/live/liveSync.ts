// Classroom sync (plan v1.2 PR 3): WebSocket messages are hints to refetch GET /live/{id}.
// - a burst of messages makes one refetch, after a random 300–800 ms (60 students do not refetch in step)
// - poll every 20 s while the socket is open, every 5 s while it is not
// - reconnect with backoff (1 s, 2 s, 4 s … 30 s, with jitter); not after 4401/4404 (bad token, not your class)

export const REFETCH_MIN_MS = 300;
export const REFETCH_SPREAD_MS = 500;
export const POLL_OPEN_MS = 20_000;
export const POLL_CLOSED_MS = 5_000;
export const PING_MS = 25_000;
export const RECONNECT_MAX_MS = 30_000;

export function refetchDelay(rand: () => number = Math.random): number {
  return REFETCH_MIN_MS + Math.floor(rand() * REFETCH_SPREAD_MS);
}

export function pollInterval(socketOpen: boolean): number {
  return socketOpen ? POLL_OPEN_MS : POLL_CLOSED_MS;
}

export function reconnectDelay(attempt: number, rand: () => number = Math.random): number {
  const base = Math.min(RECONNECT_MAX_MS, 1000 * 2 ** Math.max(0, attempt));
  return Math.round(base * (0.5 + rand() * 0.5));
}

export function shouldReconnect(code: number): boolean {
  return code !== 4401 && code !== 4404;
}

type SocketLike = {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number }) => void) | null;
  send(data: string): void;
  close(): void;
};

export type LiveSyncOptions = {
  url: string | null;                       // null: no socket (mock token), poll only
  load: () => unknown;
  makeSocket?: (url: string) => SocketLike;
  rand?: () => number;
  now?: () => number;
};

/** Starts socket + poll. Returns a stop function. */
export function startLiveSync({ url, load, makeSocket, rand = Math.random, now = Date.now }: LiveSyncOptions): () => void {
  const make = makeSocket ?? ((u: string) => new WebSocket(u) as unknown as SocketLike);
  let stopped = false;
  let ws: SocketLike | null = null;
  let open = false;
  let attempt = 0;
  let lastLoad = now();
  let pending: ReturnType<typeof setTimeout> | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const run = () => { lastLoad = now(); load(); };
  const scheduleRefetch = () => {
    if (pending || stopped) return;
    pending = setTimeout(() => { pending = null; if (!stopped) run(); }, refetchDelay(rand));
  };

  // checked every 5 s; while the socket is open only every 20 s actually refetches
  const poll = setInterval(() => {
    if (!stopped && now() - lastLoad >= pollInterval(open) - 50) run();
  }, POLL_CLOSED_MS);
  const ping = setInterval(() => {
    try { if (ws && ws.readyState === 1) ws.send("ping"); } catch { /* ignore */ }
  }, PING_MS);

  const connect = () => {
    if (stopped || !url) return;
    try {
      ws = make(url);
    } catch {
      ws = null;
      retry = setTimeout(connect, reconnectDelay(attempt++, rand));
      return;
    }
    ws.onopen = () => {
      open = true;
      if (attempt > 0) scheduleRefetch();    // back after a gap: messages may have been missed
      attempt = 0;
    };
    ws.onmessage = () => scheduleRefetch();
    ws.onclose = (ev) => {
      open = false;
      ws = null;
      if (stopped || !shouldReconnect(ev?.code ?? 0)) return;
      retry = setTimeout(connect, reconnectDelay(attempt++, rand));
    };
  };
  connect();

  return () => {
    stopped = true;
    clearInterval(poll);
    clearInterval(ping);
    if (pending) clearTimeout(pending);
    if (retry) clearTimeout(retry);
    try { ws?.close(); } catch { /* ignore */ }
  };
}
