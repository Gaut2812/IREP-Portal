/**
 * The only way lab screens reach the server. Every JSON response is parsed with its zod schema; every
 * error body is parsed as `ErrorBody`. With mocks on, MSW answers these same requests, so nothing here
 * knows whether it talks to mocks or to the API.
 */
import type { z } from "zod";
import { authHeaders } from "@/lib/api";
import { refreshKeycloakToken } from "@/lib/oidc";
import { LABS_API_BASE } from "../lib/env";
import { ErrorBody, type ErrorCode } from "./schemas";

/** A non-2xx answer from the labs API. `code` is set when the body follows the contract's Error shape. */
export class LabsApiError extends Error {
  readonly status: number;
  readonly code?: ErrorCode;
  readonly retryAfterSec?: number;
  readonly activeSessionId?: string;

  constructor(status: number, message: string, extra: { code?: ErrorCode; retryAfterSec?: number; activeSessionId?: string } = {}) {
    super(message);
    this.name = "LabsApiError";
    this.status = status;
    this.code = extra.code;
    this.retryAfterSec = extra.retryAfterSec;
    this.activeSessionId = extra.activeSessionId;
  }
}

/**
 * The request never got an answer: offline, connection dropped, DNS, CORS. Retrying is safe for reads, and
 * for commands that carry an Idempotency-Key. A cancelled request (AbortError) is not wrapped.
 */
export class LabsNetworkError extends Error {
  readonly path: string;

  constructor(path: string, cause: unknown) {
    super(`Could not reach the lab server (${path}).`, { cause });
    this.name = "LabsNetworkError";
    this.path = path;
  }
}

/** A response that does not match the contract. Always a bug on one side: shown by the lab error boundary. */
export class LabsContractError extends Error {
  readonly path: string;
  readonly issues: z.core.$ZodIssue[];

  constructor(path: string, issues: z.core.$ZodIssue[]) {
    super(`Labs API response for ${path} does not match the contract: ${issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
    this.name = "LabsContractError";
    this.path = path;
    this.issues = issues;
  }
}

export interface LabsRequestInit {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** Required on start calls (POST /lab-sessions, POST /assessments/{id}/start). Reuse it when retrying the same intent. */
  idempotencyKey?: string;
  query?: Record<string, string | number | undefined>;
  signal?: AbortSignal;
}

export function labsUrl(path: string, query?: LabsRequestInit["query"]): string {
  const url = `${LABS_API_BASE}${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined) params.set(k, String(v));
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

async function send(path: string, init: LabsRequestInit): Promise<Response> {
  const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
  const isText = typeof init.body === "string";
  const headers: Record<string, string> = { ...authHeaders() };
  if (init.body !== undefined && !isForm) headers["Content-Type"] = isText ? "text/plain" : "application/json";
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;

  const body = init.body === undefined ? undefined : isForm || isText ? (init.body as BodyInit) : JSON.stringify(init.body);
  const doFetch = async (h: Record<string, string>) => {
    try {
      return await fetch(labsUrl(path, init.query), { method: init.method ?? "GET", headers: h, body, signal: init.signal });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") throw err;
      if (init.signal?.aborted) throw err;
      throw new LabsNetworkError(path, err);
    }
  };

  let res = await doFetch(headers);
  if (res.status === 401 && typeof window !== "undefined") {
    const fresh = await refreshKeycloakToken();
    if (fresh) {
      localStorage.setItem("irep_token", fresh);
      res = await doFetch({ ...headers, Authorization: `Bearer ${fresh}` });
    }
  }
  if (!res.ok) throw await toError(res);
  return res;
}

async function toError(res: Response): Promise<LabsApiError> {
  try {
    const parsed = ErrorBody.safeParse(await res.json());
    if (parsed.success) {
      const { code, message, retryAfterSec, activeSessionId } = parsed.data.error;
      return new LabsApiError(res.status, message, { code, retryAfterSec, activeSessionId });
    }
  } catch {
    /* body was not JSON */
  }
  return new LabsApiError(res.status, res.statusText || `HTTP ${res.status}`);
}

/** JSON request whose answer is parsed with `schema`. */
export async function labsRequest<S extends z.ZodType>(schema: S, path: string, init: LabsRequestInit = {}): Promise<z.output<S>> {
  const res = await send(path, init);
  const parsed = schema.safeParse(await res.json());
  if (!parsed.success) {
    const err = new LabsContractError(path, parsed.error.issues);
    if (process.env.NODE_ENV !== "production") console.error(err);   // loud in development and tests
    throw err;
  }
  return parsed.data;
}

/** Request with no body in the answer (204 or 202 without content). */
export async function labsCommand(path: string, init: LabsRequestInit = {}): Promise<void> {
  await send(path, init);
}

/** Plain text answer (file contents). */
export async function labsText(path: string, init: LabsRequestInit = {}): Promise<string> {
  return (await send(path, init)).text();
}

/** Binary answer (zip, single file). Large downloads use a signed link instead (createDownloadLink). */
export async function labsBlob(path: string, init: LabsRequestInit = {}): Promise<Blob> {
  return (await send(path, init)).blob();
}

/** One key per user intent: create it when the student presses Launch/Start, reuse it on retries. */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
