"use client";

/**
 * Cluster tab (UI reference p5): the k3s cluster as a picture, left to right Ingress → Service → Deployment →
 * ReplicaSet → Pod, with the links Kubernetes makes (owners, Service selectors, Ingress backends), then the
 * recent events. Refreshes every 3 s while shown.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Background, type Edge, type Node, ReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { fill, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { labsApi } from "../../api/endpoints";
import { labsKeys } from "../../api/queries";
import type { Cluster, ClusterObject } from "../../api/schemas";
import { fmtTime } from "../../lib/format";

const t = labsCopy.tools;
const COLUMNS = ["Ingress", "Service", "Deployment", "ReplicaSet", "Pod"] as const;
const id = (o: Pick<ClusterObject, "kind" | "name">) => `${o.kind}/${o.name}`;
const matches = (sel: Record<string, string> | undefined, labels: Record<string, string> | undefined) =>
  !!sel && Object.keys(sel).length > 0 && Object.entries(sel).every(([k, v]) => labels?.[k] === v);

function tone(o: ClusterObject): string {
  if (o.kind === "Pod") return o.status === "Running" ? "border-success text-success" : o.status === "Pending" || o.status === "ContainerCreating" ? "border-warning text-warning" : "border-danger text-danger";
  if (o.kind === "Deployment" || o.kind === "ReplicaSet") return (o.readyReplicas ?? 0) >= (o.replicas ?? 0) && (o.replicas ?? 0) > 0 ? "border-success text-success" : "border-warning text-warning";
  return "border-term-path text-term-path";
}

function detail(o: ClusterObject): string {
  if (o.kind === "Deployment" || o.kind === "ReplicaSet") return fill(t.replicas, { ready: o.readyReplicas ?? 0, want: o.replicas ?? 0 });
  if (o.kind === "Service") return [o.status, ...(o.ports ?? []).map((p) => (p.nodePort ? `${p.port}:${p.nodePort}` : `${p.port}`))].filter(Boolean).join(" · ");
  if (o.kind === "Ingress") return o.status ?? "";
  return o.status ?? "";
}

export function clusterGraph(c: Cluster): { nodes: Node[]; edges: Edge[] } {
  const byCol: Record<(typeof COLUMNS)[number], ClusterObject[]> = {
    Ingress: c.ingresses, Service: c.services, Deployment: c.deployments, ReplicaSet: c.replicaSets.filter((r) => (r.replicas ?? 0) > 0), Pod: c.pods,
  };
  const nodes: Node[] = COLUMNS.flatMap((kind, col) => byCol[kind].map((o, row) => ({
    id: id(o),
    position: { x: col * 210, y: row * 84 },
    data: {
      label: (
        <div className={cn("rounded-tile border-l-4 bg-term-chrome px-2 py-1.5 text-left", tone(o))} data-testid={`k8s-${id(o)}`}>
          <p className="text-caption opacity-80">{o.kind}</p>
          <p className="truncate font-mono text-label text-term-text">{o.name}</p>
          <p className="text-caption">{detail(o)}</p>
        </div>
      ),
    },
    draggable: false,
    connectable: false,
    style: { width: 180, padding: 0, border: "none", background: "transparent" },
    sourcePosition: "right" as Node["sourcePosition"],
    targetPosition: "left" as Node["targetPosition"],
  })));
  const known = new Set(nodes.map((n) => n.id));
  const edges: Edge[] = [];
  const link = (from: string, to: string) => { if (known.has(from) && known.has(to)) edges.push({ id: `${from}->${to}`, source: from, target: to, animated: false }); };
  for (const g of c.ingresses) for (const b of g.backends ?? []) link(id(g), b);
  for (const s of c.services) for (const p of c.pods) if (matches(s.selector, p.labels)) link(id(s), id(p));
  for (const r of byCol.ReplicaSet) if (r.owner) link(r.owner, id(r));
  for (const p of c.pods) if (p.owner) link(p.owner, id(p));
  return { nodes, edges };
}

export default function ClusterTab({ sessionId, active }: { sessionId: string; active: boolean }) {
  const q = useQuery({
    queryKey: [...labsKeys.session(sessionId), "cluster"],
    queryFn: () => labsApi.cluster(sessionId),
    refetchInterval: active ? 3000 : false,
    enabled: active,
  });
  const graph = useMemo(() => (q.data ? clusterGraph(q.data) : null), [q.data]);
  const empty = q.data && !q.data.deployments.length && !q.data.pods.length && !q.data.services.length;

  return (
    <div className="grid h-full grid-rows-[1fr_auto] bg-term-bg text-term-text" data-testid="cluster-tab">
      <div className="relative min-h-0">
        {!q.data && <p className="absolute inset-x-0 top-6 z-10 text-center text-body opacity-70">{q.isError ? labsCopy.common.something_wrong : labsCopy.common.loading}</p>}
        {empty && <p className="absolute inset-x-0 top-6 z-10 text-center text-body">{t.cluster_empty}</p>}
        {graph && (
          <ReactFlow nodes={graph.nodes} edges={graph.edges} fitView fitViewOptions={{ padding: 0.2, maxZoom: 1 }} nodesDraggable={false}
            nodesConnectable={false} elementsSelectable={false} proOptions={{ hideAttribution: true }}>
            <Background gap={20} />
          </ReactFlow>
        )}
        <p className="absolute bottom-2 right-3 text-caption opacity-60">{t.refreshing}</p>
      </div>
      <section className="max-h-40 overflow-y-auto border-t border-term-line px-3 py-2" aria-labelledby="k8s-events">
        <h3 id="k8s-events" className="mb-1 text-label font-medium">{t.cluster_events}</h3>
        {!q.data?.events.length ? <p className="text-label opacity-70">{t.no_events}</p> : (
          <ul className="space-y-0.5 font-mono text-caption">
            {[...q.data.events].reverse().slice(0, 20).map((e, i) => (
              <li key={i} className={e.type === "Warning" ? "text-warning" : undefined}>
                {fmtTime(e.at)} · {e.reason} · {e.object} · {e.message}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
