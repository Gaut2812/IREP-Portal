import { WS_BASE } from "@/lib/api";

export function watchMessages(path: string, token: string | null, refresh: () => void) {
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let delay = 1000;

  function connect() {
    if (closed || !token || token.startsWith("mock")) return;
    socket = new WebSocket(`${WS_BASE}${path}?token=${encodeURIComponent(token)}`);
    socket.onmessage = refresh;
    socket.onopen = () => {
      delay = 1000;
      refresh();
    };
    socket.onclose = (event) => {
      if (closed || [4401, 4403, 4404].includes(event.code)) return;
      retry = setTimeout(connect, delay);
      delay = Math.min(30_000, delay * 2);
    };
  }

  connect();
  return () => {
    closed = true;
    clearTimeout(retry);
    socket?.close();
  };
}
