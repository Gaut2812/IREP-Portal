/**
 * Terminal transports (plan v1.5 §5.2, contracts/labs.ws.md). Built in milestone M3:
 * MockTransport (mocks), JupyterTerminalTransport (pilot), AgentTransport (later), SpectateTransport (read-only).
 * LabTerminal only ever sees this interface.
 */
export type TransportStatus = "connecting" | "open" | "reconnecting" | "closed" | "failed";

export interface TerminalTransport {
  connect(o: { wsUrl: string; ticket?: string; token?: string; terminalName?: string; cols: number; rows: number }): void;
  send(data: Uint8Array | string): void;
  resize(cols: number, rows: number): void;
  close(): void;
  onData(cb: (d: Uint8Array) => void): void;
  onStatus(cb: (s: TransportStatus, info?: { code?: number; reason?: string }) => void): void;
  onLatency(cb: (ms: number) => void): void;
}

/**
 * The trainer's live view (risk 3). Deliberately not a TerminalTransport: it has no `send` and no `resize`,
 * so no code path can type into a student's terminal.
 */
export interface SpectateTransport {
  connect(o: { wsUrl: string; ticket?: string; token?: string; terminalName?: string }): void;
  close(): void;
  onData(cb: (d: Uint8Array) => void): void;
  /** `unavailable` = the server could not confirm read-only: show "Live view unavailable", never a terminal. */
  onStatus(cb: (s: TransportStatus | "unavailable", info?: { reason?: string }) => void): void;
}
