"use client";

/**
 * The notebook's kernel: asks the lab for a grant, then speaks Jupyter messaging through `KernelClient`
 * (transport/kernel.ts). A notebook keeps its kernel while the lab runs: closing and reopening the tab, or a React
 * remount, reconnects to the same kernel, as JupyterLab does.
 */
import { useEffect, useState } from "react";
import { LabsApiError } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import type { KernelGrant } from "../../api/schemas";
import { KernelClient, type KernelState } from "../../transport/kernel";

const kernelIds = new Map<string, string>();   // `${sessionId}\n${path}` -> kernelId

export interface KernelHandle {
  client: KernelClient | null;
  /** The lab's id for this kernel (matches `kernel_died` events and the Variables panel). */
  kernelId?: string;
  state: KernelState;
  /** "3.12" once the kernel answered. */
  version?: string;
  retry(): void;
}

async function grantFor(sessionId: string, path: string): Promise<KernelGrant> {
  const key = `${sessionId}\n${path}`;
  const known = kernelIds.get(key);
  if (known) {
    try {
      return await labsApi.openKernel(sessionId, { kernelId: known });
    } catch (e) {
      if (!(e instanceof LabsApiError && e.status === 404)) throw e;
      kernelIds.delete(key);   // the kernel is gone (shut down, or the lab was reset): start another
    }
  }
  const grant = await labsApi.openKernel(sessionId, { notebookPath: path });
  kernelIds.set(key, grant.kernelId);
  return grant;
}

export function useKernel(sessionId: string, path: string, onNotice?: (text: string) => void): KernelHandle {
  const [client, setClient] = useState<KernelClient | null>(null);
  const [kernelId, setKernelId] = useState<string>();
  const [state, setState] = useState<KernelState>("connecting");
  const [version, setVersion] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let c: KernelClient | null = null;
    const offs: (() => void)[] = [];
    (async () => {
      try {
        const grant = await grantFor(sessionId, path);
        if (cancelled) return;
        const kernelId = grant.kernelId;
        c = new KernelClient({
          grant,
          regrant: () => labsApi.openKernel(sessionId, { kernelId }),
          interrupt: () => labsApi.interruptKernel(sessionId, kernelId),
          restart: () => labsApi.restartKernel(sessionId, kernelId),
        });
        offs.push(c.onState((s) => { if (!cancelled) setState(s); }));
        if (onNotice) offs.push(c.onNotice(onNotice));
        setState("connecting");
        setClient(c);
        setKernelId(kernelId);
        await c.connect();
        if (!cancelled) setVersion(c.languageInfo?.version);
      } catch {
        if (!cancelled) setState("failed");
      }
    })();
    return () => {
      cancelled = true;
      for (const off of offs) off();
      c?.close();
    };
  }, [sessionId, path, attempt, onNotice]);

  return { client, kernelId, state, version, retry: () => setAttempt((n) => n + 1) };
}
