"use client";

/** Logs tab (UI reference p5): pick a pod, read its last 200 log lines; Follow refreshes every 3 s. */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { labsCopy } from "@/components/labs/copy";
import { labsApi } from "../../api/endpoints";
import { labsKeys } from "../../api/queries";

const t = labsCopy.tools;

export default function LogsTab({ sessionId, active }: { sessionId: string; active: boolean }) {
  const cluster = useQuery({
    queryKey: [...labsKeys.session(sessionId), "cluster"],
    queryFn: () => labsApi.cluster(sessionId),
    refetchInterval: active ? 5000 : false,
    enabled: active,
  });
  const pods = cluster.data?.pods ?? [];
  const [picked, setPicked] = useState<string>();
  const pod = picked && pods.some((p) => p.name === picked) ? picked : pods[0]?.name;
  const [follow, setFollow] = useState(true);
  const logs = useQuery({
    queryKey: [...labsKeys.session(sessionId), "logs", pod ?? ""],
    queryFn: () => labsApi.logs(sessionId, pod!, undefined, 200),
    enabled: active && !!pod,
    refetchInterval: active && follow ? 3000 : false,
  });
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => { if (follow && box.current) box.current.scrollTop = box.current.scrollHeight; }, [logs.data, follow]);

  return (
    <div className="flex h-full flex-col bg-term-bg text-term-text" data-testid="logs-tab">
      <div className="flex flex-wrap items-center gap-2 border-b border-term-line px-3 py-2 text-label">
        <label htmlFor="logs-pod" className="opacity-70">{t.logs_pod}</label>
        <select id="logs-pod" value={pod ?? ""} onChange={(e) => setPicked(e.target.value)} disabled={!pods.length}
          className="rounded-tile border border-term-line bg-term-chrome px-2 py-1 font-mono text-label text-term-text">
          {pods.map((p) => <option key={p.name} value={p.name}>{p.name} ({p.status})</option>)}
        </select>
        <label className="ml-auto flex items-center gap-1.5">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />{t.follow}
        </label>
      </div>
      <pre ref={box} className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap px-3 py-2 font-mono text-label" data-testid="logs-lines">
        {!pods.length ? t.logs_none : logs.data && !logs.data.lines.length ? t.logs_empty : (logs.data?.lines ?? []).join("\n")}
      </pre>
    </div>
  );
}
