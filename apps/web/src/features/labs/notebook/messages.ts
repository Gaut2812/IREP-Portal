/**
 * Jupyter messaging protocol 5.3 (contracts/labs.ws.md §5): the messages the AI Notebook uses, parsed with zod like
 * every other labs socket message. A message that does not parse, or a type the editor does not use, is dropped.
 */
import { z } from "zod";
import type { NbOutput } from "./nbformat";

export const PROTOCOL_VERSION = "5.3";
export type Channel = "shell" | "iopub" | "stdin" | "control";

const Header = z.object({
  msg_id: z.string(),
  msg_type: z.string(),
  session: z.string(),
  username: z.string().optional(),
  date: z.string().optional(),
  version: z.string().optional(),
});
const Bundle = z.record(z.string(), z.unknown());

/** The content of each message type the editor reads. */
const CONTENT = {
  status: z.object({ execution_state: z.enum(["busy", "idle", "starting", "restarting", "dead"]) }),
  stream: z.object({ name: z.enum(["stdout", "stderr"]), text: z.string() }),
  display_data: z.object({ data: Bundle, metadata: Bundle.default({}), transient: Bundle.optional() }),
  update_display_data: z.object({ data: Bundle, metadata: Bundle.default({}), transient: Bundle.optional() }),
  execute_result: z.object({ data: Bundle, metadata: Bundle.default({}), execution_count: z.number().int().nullable() }),
  error: z.object({ ename: z.string(), evalue: z.string(), traceback: z.array(z.string()) }),
  execute_input: z.object({ code: z.string(), execution_count: z.number().int().nullable().optional() }),
  clear_output: z.object({ wait: z.boolean().default(false) }),
  execute_reply: z.object({ status: z.enum(["ok", "error", "aborted"]), execution_count: z.number().int().nullable().optional() }),
  complete_reply: z.object({
    status: z.enum(["ok", "error"]), matches: z.array(z.string()).default([]),
    cursor_start: z.number().int().default(0), cursor_end: z.number().int().default(0),
  }),
  inspect_reply: z.object({ status: z.enum(["ok", "error"]), found: z.boolean().default(false), data: Bundle.default({}) }),
  kernel_info_reply: z.object({
    status: z.enum(["ok", "error"]).default("ok"),
    implementation: z.string().optional(),
    language_info: z.looseObject({ name: z.string(), version: z.string().optional() }).optional(),
  }),
  input_request: z.object({ prompt: z.string().default(""), password: z.boolean().default(false) }),
} as const;

export type KernelMsgType = keyof typeof CONTENT;
type Contents = { [K in KernelMsgType]: z.output<(typeof CONTENT)[K]> };

export type KernelMessage = {
  [K in KernelMsgType]: {
    channel: Channel;
    header: z.output<typeof Header> & { msg_type: K };
    parent_header: { msg_id?: string; msg_type?: string };
    content: Contents[K];
  }
}[KernelMsgType];

const Envelope = z.object({
  channel: z.enum(["shell", "iopub", "stdin", "control"]),
  header: Header,
  parent_header: z.looseObject({ msg_id: z.string().optional(), msg_type: z.string().optional() }).default({}),
  content: z.unknown(),
});

/** Parses one message from the socket. Returns null for anything malformed or of a type the editor does not use. */
export function parseKernelMessage(raw: unknown): KernelMessage | null {
  const env = Envelope.safeParse(raw);
  if (!env.success) return null;
  const type = env.data.header.msg_type;
  if (!(type in CONTENT)) return null;
  const content = CONTENT[type as KernelMsgType].safeParse(env.data.content);
  if (!content.success) return null;
  const parent = env.data.parent_header as { msg_id?: string; msg_type?: string };
  return { channel: env.data.channel, header: env.data.header, parent_header: parent, content: content.data } as KernelMessage;
}

/** A message the client sends. */
export interface OutgoingMessage {
  channel: Channel;
  header: { msg_id: string; msg_type: string; session: string; username: string; date: string; version: string };
  parent_header: Record<string, unknown>;
  metadata: Record<string, unknown>;
  content: Record<string, unknown>;
  buffers: [];
}

let counter = 0;
export function newMsgId(): string {
  counter += 1;
  const rnd = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
  return `${rnd}_${counter}`;
}

export function makeMessage(
  msgType: string, content: Record<string, unknown>, o: { channel: Channel; session: string; parent?: { msg_id: string; msg_type: string } },
): OutgoingMessage {
  return {
    channel: o.channel,
    header: { msg_id: newMsgId(), msg_type: msgType, session: o.session, username: "student", date: new Date().toISOString(), version: PROTOCOL_VERSION },
    parent_header: o.parent ?? {},
    metadata: {},
    content,
    buffers: [],
  };
}

/** A kernel output message as a notebook output (nbformat 4), or null for messages that are not outputs. */
export function messageToOutput(m: KernelMessage): NbOutput | null {
  switch (m.header.msg_type) {
    case "stream": {
      const c = m.content as Contents["stream"];
      return { output_type: "stream", name: c.name, text: c.text, extra: {} };
    }
    case "display_data": {
      const c = m.content as Contents["display_data"];
      return { output_type: "display_data", data: c.data, metadata: c.metadata, extra: {} };
    }
    case "execute_result": {
      const c = m.content as Contents["execute_result"];
      return { output_type: "execute_result", data: c.data, metadata: c.metadata, execution_count: c.execution_count, extra: {} };
    }
    case "error": {
      const c = m.content as Contents["error"];
      return { output_type: "error", ename: c.ename, evalue: c.evalue, traceback: c.traceback, extra: {} };
    }
    default:
      return null;
  }
}

export type { Contents as KernelContents };
