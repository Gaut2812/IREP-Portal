/**
 * k3s cluster of the mock Docker & Kubernetes machine: Deployments with ReplicaSets and Pods, Services with
 * deterministic NodePorts (first one 30080), Pods, ConfigMaps, Ingresses, Namespaces and events.
 * Pods spend 3 s in ContainerCreating, then run; an image that cannot be pulled stays in ImagePullBackOff.
 */
import { LineCounter, parseAllDocuments } from "yaml";
import type { components } from "../../api/types.gen";
import { mockNow } from "../clock";
import { hexId, parseImageRef, PULLABLE } from "./docker";

type ClusterApi = components["schemas"]["Cluster"];
type Labels = Record<string, string>;

export const POD_START_MS = 3000;
export const NODE_NAME = "irep-k8s";

export interface ContainerSpec { name: string; image: string; ports: number[]; probes: Array<"readiness" | "liveness" | "startup"> }

export interface Deployment {
  name: string; namespace: string; labels: Labels; selector: Labels; templateLabels: Labels;
  replicas: number; containers: ContainerSpec[]; created: number; revision: number;
  podBirths: number[];                 // creation time per replica of the current ReplicaSet
  replicaSets: Array<{ hash: string; created: number }>;   // last one is current
  manifest: string;
}
export interface Service {
  name: string; namespace: string; type: "ClusterIP" | "NodePort" | "LoadBalancer"; selector: Labels; clusterIP: string; created: number;
  ports: Array<{ port: number; targetPort: number; nodePort?: number; protocol: string }>; manifest: string;
}
export interface Pod { name: string; namespace: string; labels: Labels; containers: ContainerSpec[]; created: number; manifest: string }
export interface Ingress { name: string; namespace: string; rules: Array<{ host: string; path: string; service: string; port: number }>; created: number; manifest: string }
export interface ConfigMap { name: string; namespace: string; data: Record<string, string>; created: number; manifest: string }
export interface ClusterEvent { type: "Normal" | "Warning"; reason: string; message: string; object: string; at: number }

export interface DerivedPod { name: string; namespace: string; labels: Labels; image: string; owner?: string; phase: string; ready: boolean; created: number; probes: ContainerSpec["probes"]; restarts: number }

export type ApplyResult = { ok: true; lines: string[] } | { ok: false; error: string };

const pullable = (image: string) => !!PULLABLE[parseImageRef(image).repo];
const key = (ns: string, name: string) => `${ns}/${name}`;

export class MockCluster {
  readonly namespaces = new Set(["default", "kube-system", "kube-public"]);
  readonly deployments = new Map<string, Deployment>();
  readonly services = new Map<string, Service>();
  readonly pods = new Map<string, Pod>();
  readonly ingresses = new Map<string, Ingress>();
  readonly configMaps = new Map<string, ConfigMap>();
  readonly events: ClusterEvent[] = [];
  private ipSeq = 10;
  readonly created = mockNow() - 10 * 24 * 3600_000;

  constructor() {
    this.services.set(key("default", "kubernetes"), {
      name: "kubernetes", namespace: "default", type: "ClusterIP", selector: {}, clusterIP: "10.43.0.1", created: this.created,
      ports: [{ port: 443, targetPort: 6443, protocol: "TCP" }], manifest: "",
    });
  }

  /**
   * k3s in this lab shares the Docker engine's images (the lab image sets this up), so `docker build -t shop-app:v1`
   * followed by a Deployment using `shop-app:v1` runs, as in the reference (p5). Set by MockMachine.
   */
  localImage: (image: string) => boolean = () => false;

  private canRun(image: string): boolean {
    return pullable(image) || this.localImage(image);
  }

  /** Moves every object's creation time back by `ms` (mock presets that open mid-session). */
  ageAll(ms: number): void {
    for (const d of this.deployments.values()) {
      d.created -= ms;
      d.podBirths = d.podBirths.map((b) => b - ms);
      d.replicaSets = d.replicaSets.map((r) => ({ ...r, created: r.created - ms }));
    }
    for (const x of [...this.services.values(), ...this.pods.values(), ...this.ingresses.values(), ...this.configMaps.values()]) x.created -= ms;
    for (const e of this.events) e.at -= ms;
  }

  private event(type: ClusterEvent["type"], reason: string, object: string, message: string) {
    this.events.push({ type, reason, object, message, at: mockNow() });
    if (this.events.length > 200) this.events.shift();
  }

  // ---------------------------------------------------------------- deployments

  createDeployment(o: { name: string; namespace?: string; image: string; replicas?: number; port?: number; manifest?: string }): ApplyResult {
    const ns = o.namespace ?? "default";
    if (this.deployments.has(key(ns, o.name))) return { ok: false, error: `error: failed to create deployment: deployments.apps "${o.name}" already exists` };
    const labels = { app: o.name };
    this.upsertDeployment({
      name: o.name, namespace: ns, labels, selector: labels, templateLabels: labels, replicas: o.replicas ?? 1,
      containers: [{ name: parseImageRef(o.image).repo.split("/").pop()!, image: o.image, ports: o.port ? [o.port] : [], probes: [] }],
      manifest: o.manifest ?? "",
    });
    return { ok: true, lines: [`deployment.apps/${o.name} created`] };
  }

  private upsertDeployment(d: Omit<Deployment, "created" | "revision" | "podBirths" | "replicaSets">): "created" | "configured" | "unchanged" {
    const k = key(d.namespace, d.name);
    const now = mockNow();
    const existing = this.deployments.get(k);
    const hash = (spec: ContainerSpec[], labels: Labels) => hexId(`rs:${d.name}:${JSON.stringify(spec)}:${JSON.stringify(labels)}`, 10).replace(/^[0-9]/, "c");
    if (!existing) {
      const h = hash(d.containers, d.templateLabels);
      this.deployments.set(k, { ...d, created: now, revision: 1, podBirths: Array(d.replicas).fill(now), replicaSets: [{ hash: h, created: now }] });
      this.event("Normal", "ScalingReplicaSet", `deployment/${d.name}`, `Scaled up replica set ${d.name}-${h} to ${d.replicas}`);
      for (const c of d.containers) if (!this.canRun(c.image)) this.event("Warning", "Failed", `pod/${d.name}`, `Failed to pull image "${c.image}": not found`);
      return "created";
    }
    const newHash = hash(d.containers, d.templateLabels);
    const current = existing.replicaSets[existing.replicaSets.length - 1];
    const before = JSON.stringify([existing.replicas, existing.containers, existing.labels, existing.selector]);
    const after = JSON.stringify([d.replicas, d.containers, d.labels, d.selector]);
    if (before === after) return "unchanged";
    if (newHash !== current.hash) {
      existing.replicaSets.push({ hash: newHash, created: now });
      existing.revision += 1;
      existing.podBirths = Array(d.replicas).fill(now);
      this.event("Normal", "ScalingReplicaSet", `deployment/${d.name}`, `Scaled up replica set ${d.name}-${newHash} to ${d.replicas}`);
    } else this.resize(existing, d.replicas);
    Object.assign(existing, { labels: d.labels, selector: d.selector, templateLabels: d.templateLabels, containers: d.containers, replicas: d.replicas, manifest: d.manifest || existing.manifest });
    return "configured";
  }

  private resize(d: Deployment, replicas: number) {
    const now = mockNow();
    if (replicas > d.podBirths.length) d.podBirths.push(...Array(replicas - d.podBirths.length).fill(now));
    else d.podBirths.length = replicas;
    if (replicas !== d.replicas) {
      const rs = d.replicaSets[d.replicaSets.length - 1];
      this.event("Normal", "ScalingReplicaSet", `deployment/${d.name}`, `Scaled ${replicas > d.replicas ? "up" : "down"} replica set ${d.name}-${rs.hash} to ${replicas}`);
    }
    d.replicas = replicas;
  }

  scale(name: string, replicas: number, ns = "default"): ApplyResult {
    const d = this.deployments.get(key(ns, name));
    if (!d) return { ok: false, error: `Error from server (NotFound): deployments.apps "${name}" not found` };
    this.resize(d, replicas);
    return { ok: true, lines: [`deployment.apps/${name} scaled`] };
  }

  setImage(name: string, container: string, image: string, ns = "default"): ApplyResult {
    const d = this.deployments.get(key(ns, name));
    if (!d) return { ok: false, error: `Error from server (NotFound): deployments.apps "${name}" not found` };
    const c = d.containers.find((x) => x.name === container);
    if (!c) return { ok: false, error: `error: unable to find container named "${container}"` };
    const containers = d.containers.map((x) => (x.name === container ? { ...x, image } : x));
    this.upsertDeployment({ ...d, containers });
    return { ok: true, lines: [`deployment.apps/${name} image updated`] };
  }

  // ---------------------------------------------------------------- services

  private allocateNodePort(): number {
    const used = new Set([...this.services.values()].flatMap((s) => s.ports.map((p) => p.nodePort).filter(Boolean)));
    let p = 30080;
    while (used.has(p)) p += 1;
    return p;
  }

  private clusterIP(): string {
    this.ipSeq += 1;
    return `10.43.${Math.floor(this.ipSeq / 250)}.${(this.ipSeq % 250) + 2}`;
  }

  expose(o: { name: string; namespace?: string; port: number; targetPort?: number; type?: Service["type"]; serviceName?: string }): ApplyResult {
    const ns = o.namespace ?? "default";
    const d = this.deployments.get(key(ns, o.name));
    if (!d) return { ok: false, error: `Error from server (NotFound): deployments.apps "${o.name}" not found` };
    const svcName = o.serviceName ?? o.name;
    if (this.services.has(key(ns, svcName))) return { ok: false, error: `Error from server (AlreadyExists): services "${svcName}" already exists` };
    const type = o.type ?? "ClusterIP";
    this.services.set(key(ns, svcName), {
      name: svcName, namespace: ns, type, selector: { ...d.selector }, clusterIP: this.clusterIP(), created: mockNow(), manifest: "",
      ports: [{ port: o.port, targetPort: o.targetPort ?? o.port, protocol: "TCP", ...(type !== "ClusterIP" ? { nodePort: this.allocateNodePort() } : {}) }],
    });
    return { ok: true, lines: [`service/${svcName} exposed`] };
  }

  // ---------------------------------------------------------------- reads

  podsFor(d: Deployment): DerivedPod[] {
    const rs = d.replicaSets[d.replicaSets.length - 1];
    const now = mockNow();
    return d.podBirths.map((born, i) => {
      const image = d.containers[0]?.image ?? "";
      const ok = d.containers.every((c) => this.canRun(c.image));
      const phase = !ok ? "ImagePullBackOff" : now - born < POD_START_MS ? "ContainerCreating" : "Running";
      return {
        name: `${d.name}-${rs.hash}-${hexId(`pod:${rs.hash}:${i}`, 5).replace(/[0-9]/g, (c) => "bcdfghjklm"[Number(c)])}`,
        namespace: d.namespace, labels: { ...d.templateLabels, "pod-template-hash": rs.hash }, image, owner: `ReplicaSet/${d.name}-${rs.hash}`,
        phase, ready: phase === "Running", created: born, probes: d.containers.flatMap((c) => c.probes), restarts: 0,
      };
    });
  }

  allPods(ns?: string): DerivedPod[] {
    const now = mockNow();
    const fromDeployments = [...this.deployments.values()].filter((d) => !ns || d.namespace === ns).flatMap((d) => this.podsFor(d));
    const standalone = [...this.pods.values()].filter((p) => !ns || p.namespace === ns).map((p): DerivedPod => {
      const ok = p.containers.every((c) => this.canRun(c.image));
      const phase = !ok ? "ImagePullBackOff" : now - p.created < POD_START_MS ? "ContainerCreating" : "Running";
      return { name: p.name, namespace: p.namespace, labels: p.labels, image: p.containers[0]?.image ?? "", phase, ready: phase === "Running", created: p.created, probes: p.containers.flatMap((c) => c.probes), restarts: 0 };
    });
    return [...fromDeployments, ...standalone];
  }

  readyReplicas(d: Deployment): number {
    return this.podsFor(d).filter((p) => p.ready).length;
  }

  /** Ready pods a Service's selector reaches. */
  endpoints(s: Service): DerivedPod[] {
    const sel = Object.entries(s.selector);
    if (!sel.length) return [];
    return this.allPods(s.namespace).filter((p) => p.ready && sel.every(([k, v]) => p.labels[k] === v));
  }

  /** NodePorts with at least one ready endpoint, as listening host ports. */
  nodePorts(): Map<number, Service> {
    const out = new Map<number, Service>();
    for (const s of this.services.values()) for (const p of s.ports) if (p.nodePort) out.set(p.nodePort, s);
    return out;
  }

  deployment(name: string, ns = "default") { return this.deployments.get(key(ns, name)); }
  service(name: string, ns = "default") { return this.services.get(key(ns, name)); }

  delete(kind: string, name: string, ns = "default"): ApplyResult {
    const k = key(ns, name);
    const maps: Record<string, [Map<string, unknown>, string]> = {
      deployment: [this.deployments, "deployment.apps"], service: [this.services, "service"], pod: [this.pods, "pod"],
      ingress: [this.ingresses, "ingress.networking.k8s.io"], configmap: [this.configMaps, "configmap"],
    };
    const entry = maps[kind];
    if (!entry) return { ok: false, error: `error: the server doesn't have a resource type "${kind}"` };
    if (kind === "pod" && !this.pods.has(k)) {
      // Deleting a Deployment's pod: the ReplicaSet replaces it at once.
      const d = [...this.deployments.values()].find((x) => x.namespace === ns && this.podsFor(x).some((p) => p.name === name));
      if (d) {
        const i = this.podsFor(d).findIndex((p) => p.name === name);
        d.podBirths[i] = mockNow();
        return { ok: true, lines: [`pod "${name}" deleted`] };
      }
    }
    if (!entry[0].delete(k)) return { ok: false, error: `Error from server (NotFound): ${entry[1].split(".")[0]}s "${name}" not found` };
    return { ok: true, lines: [`${entry[1]} "${name}" deleted`] };
  }

  // ---------------------------------------------------------------- YAML

  /** Syntax and basic manifest checks with line numbers, for the YAML tab and `kubectl apply`. */
  validate(text: string): Array<{ line: number; message: string }> {
    const lc = new LineCounter();
    const docs = parseAllDocuments(text, { lineCounter: lc });
    const errors: Array<{ line: number; message: string }> = [];
    for (const doc of docs) {
      for (const e of doc.errors) errors.push({ line: e.linePos?.[0].line ?? 1, message: e.message.split("\n")[0] });
      if (doc.errors.length) continue;
      const obj = doc.toJS() as Record<string, unknown> | null;
      if (obj === null || obj === undefined) continue;
      const line = lc.linePos(doc.range[0]).line;
      errors.push(...manifestErrors(obj).map((message) => ({ line, message })));
    }
    return errors;
  }

  apply(text: string, file: string): ApplyResult {
    const errors = this.validate(text);
    if (errors.length) return { ok: false, error: `error: error validating "${file}": line ${errors[0].line}: ${errors[0].message}` };
    const lines: string[] = [];
    for (const doc of parseAllDocuments(text)) {
      const obj = doc.toJS() as Manifest | null;
      if (!obj) continue;
      const r = this.applyOne(obj, doc.toString());
      if (!r.ok) return r;
      lines.push(...r.lines);
    }
    return lines.length ? { ok: true, lines } : { ok: false, error: `error: no objects passed to apply` };
  }

  private applyOne(m: Manifest, manifest: string): ApplyResult {
    const ns = m.metadata?.namespace ?? "default";
    const name = m.metadata!.name!;
    if (!this.namespaces.has(ns) && m.kind !== "Namespace") return { ok: false, error: `Error from server (NotFound): namespaces "${ns}" not found` };
    const containers = (list: RawContainer[] | undefined): ContainerSpec[] => (list ?? []).map((c) => ({
      name: c.name ?? "app", image: c.image ?? "",
      ports: (c.ports ?? []).map((p) => Number(p.containerPort)).filter((n) => !Number.isNaN(n)),
      probes: (["readinessProbe", "livenessProbe", "startupProbe"] as const).filter((p) => c[p]).map((p) => p.replace("Probe", "") as ContainerSpec["probes"][number]),
    }));
    switch (m.kind) {
      case "Namespace": {
        const had = this.namespaces.has(name);
        this.namespaces.add(name);
        return { ok: true, lines: [`namespace/${name} ${had ? "unchanged" : "created"}`] };
      }
      case "Deployment": {
        const tmplLabels = m.spec?.template?.metadata?.labels ?? {};
        const selector = m.spec?.selector?.matchLabels ?? {};
        const result = this.upsertDeployment({
          name, namespace: ns, labels: m.metadata?.labels ?? tmplLabels, selector, templateLabels: tmplLabels,
          replicas: Number(m.spec?.replicas ?? 1), containers: containers(m.spec?.template?.spec?.containers), manifest,
        });
        return { ok: true, lines: [`deployment.apps/${name} ${result}`] };
      }
      case "Service": {
        const k = key(ns, name);
        const existing = this.services.get(k);
        const type = (m.spec?.type ?? "ClusterIP") as Service["type"];
        const ports: Service["ports"] = [];
        for (const p of m.spec?.ports ?? []) {
          let nodePort: number | undefined;
          if (type !== "ClusterIP") {
            if (p.nodePort !== undefined) {
              nodePort = Number(p.nodePort);
              if (nodePort < 30000 || nodePort > 32767) return { ok: false, error: `The Service "${name}" is invalid: spec.ports[0].nodePort: Invalid value: ${nodePort}: provided port is not in the valid range. The range of valid ports is 30000-32767` };
              const owner = this.nodePorts().get(nodePort);
              if (owner && owner.name !== name) return { ok: false, error: `The Service "${name}" is invalid: spec.ports[0].nodePort: Invalid value: ${nodePort}: provided port is already allocated` };
            } else nodePort = existing?.ports.find((x) => x.port === Number(p.port))?.nodePort ?? this.allocateNodePort();
          }
          ports.push({ port: Number(p.port), targetPort: Number(p.targetPort ?? p.port), protocol: p.protocol ?? "TCP", ...(nodePort ? { nodePort } : {}) });
        }
        const next: Service = { name, namespace: ns, type, selector: m.spec?.selector ?? {}, ports, clusterIP: existing?.clusterIP ?? this.clusterIP(), created: existing?.created ?? mockNow(), manifest };
        const same = existing && JSON.stringify([existing.type, existing.selector, existing.ports]) === JSON.stringify([next.type, next.selector, next.ports]);
        this.services.set(k, next);
        return { ok: true, lines: [`service/${name} ${!existing ? "created" : same ? "unchanged" : "configured"}`] };
      }
      case "Pod": {
        const existed = this.pods.has(key(ns, name));
        this.pods.set(key(ns, name), { name, namespace: ns, labels: m.metadata?.labels ?? {}, containers: containers(m.spec?.containers), created: this.pods.get(key(ns, name))?.created ?? mockNow(), manifest });
        return { ok: true, lines: [`pod/${name} ${existed ? "configured" : "created"}`] };
      }
      case "ConfigMap": {
        const existed = this.configMaps.has(key(ns, name));
        this.configMaps.set(key(ns, name), { name, namespace: ns, data: m.data ?? {}, created: mockNow(), manifest });
        return { ok: true, lines: [`configmap/${name} ${existed ? "configured" : "created"}`] };
      }
      case "Ingress": {
        const existed = this.ingresses.has(key(ns, name));
        const rules = (m.spec?.rules ?? []).flatMap((r) => (r.http?.paths ?? []).map((p) => ({
          host: r.host ?? "*", path: p.path ?? "/", service: p.backend?.service?.name ?? "", port: Number(p.backend?.service?.port?.number ?? 80),
        })));
        this.ingresses.set(key(ns, name), { name, namespace: ns, rules, created: mockNow(), manifest });
        return { ok: true, lines: [`ingress.networking.k8s.io/${name} ${existed ? "configured" : "created"}`] };
      }
      default:
        return { ok: false, error: `error: resource mapping not found for name: "${name}": no matches for kind "${m.kind}"` };
    }
  }

  // ---------------------------------------------------------------- API shape (GET /cluster)

  toApi(ns?: string): ClusterApi {
    const iso = (t: number) => new Date(t).toISOString();
    const inNs = <T extends { namespace: string }>(x: T) => !ns || x.namespace === ns;
    const deployments = [...this.deployments.values()].filter(inNs);
    return {
      nodes: [{ kind: "Node", name: NODE_NAME, namespace: "", status: "Ready", labels: { "node-role.kubernetes.io/control-plane": "true" } }],
      deployments: deployments.map((d) => ({
        kind: "Deployment", name: d.name, namespace: d.namespace, labels: d.labels, selector: d.selector, replicas: d.replicas,
        readyReplicas: this.readyReplicas(d), image: d.containers[0]?.image, status: `${this.readyReplicas(d)}/${d.replicas}`,
        probes: [...new Set(d.containers.flatMap((c) => c.probes))],
      })),
      replicaSets: deployments.flatMap((d) => d.replicaSets.map((rs, i) => {
        const current = i === d.replicaSets.length - 1;
        return {
          kind: "ReplicaSet", name: `${d.name}-${rs.hash}`, namespace: d.namespace, owner: `Deployment/${d.name}`,
          replicas: current ? d.replicas : 0, readyReplicas: current ? this.readyReplicas(d) : 0, labels: { ...d.templateLabels, "pod-template-hash": rs.hash },
        };
      })),
      pods: this.allPods(ns).map((p) => ({
        kind: "Pod", name: p.name, namespace: p.namespace, labels: p.labels, status: p.phase, image: p.image,
        ...(p.owner ? { owner: p.owner } : {}), probes: [...new Set(p.probes)],
      })),
      services: [...this.services.values()].filter(inNs).map((s) => ({
        kind: "Service", name: s.name, namespace: s.namespace, selector: s.selector, status: s.type,
        ports: s.ports.map((p) => ({ port: p.port, protocol: p.protocol, ...(p.nodePort ? { nodePort: p.nodePort } : {}) })),
      })),
      ingresses: [...this.ingresses.values()].filter(inNs).map((g) => ({
        kind: "Ingress", name: g.name, namespace: g.namespace, status: [...new Set(g.rules.map((r) => r.host))].join(","),
        backends: [...new Set(g.rules.map((r) => `Service/${r.service}`))],
      })),
      events: this.events.slice(-50).map((e) => ({ type: e.type, reason: e.reason, message: e.message, object: e.object, at: iso(e.at) })),
    };
  }
}

// ---------------------------------------------------------------- manifest typing and checks

interface RawContainer {
  name?: string; image?: string; ports?: Array<{ containerPort?: number | string }>;
  readinessProbe?: unknown; livenessProbe?: unknown; startupProbe?: unknown;
}
interface Manifest {
  apiVersion?: string; kind?: string;
  metadata?: { name?: string; namespace?: string; labels?: Labels };
  data?: Record<string, string>;
  spec?: {
    replicas?: number | string; type?: string; selector?: Labels & { matchLabels?: Labels };
    template?: { metadata?: { labels?: Labels }; spec?: { containers?: RawContainer[] } };
    containers?: RawContainer[];
    ports?: Array<{ port?: number | string; targetPort?: number | string; nodePort?: number | string; protocol?: string }>;
    rules?: Array<{ host?: string; http?: { paths?: Array<{ path?: string; backend?: { service?: { name?: string; port?: { number?: number } } } }> } }>;
  };
}

const KINDS = ["Deployment", "Service", "Pod", "ConfigMap", "Ingress", "Namespace"];

function manifestErrors(raw: Record<string, unknown>): string[] {
  const m = raw as Manifest;
  const errs: string[] = [];
  if (!m.apiVersion) errs.push("apiVersion not set");
  if (!m.kind) errs.push("kind not set");
  else if (!KINDS.includes(m.kind)) errs.push(`unknown kind "${m.kind}" (the lab supports ${KINDS.join(", ")})`);
  if (!m.metadata?.name) errs.push("metadata.name is required");
  if (m.kind === "Deployment") {
    const containers = m.spec?.template?.spec?.containers ?? [];
    if (!containers.length) errs.push("spec.template.spec.containers: Required value");
    containers.forEach((c, i) => { if (!c.image) errs.push(`spec.template.spec.containers[${i}].image: Required value`); });
    const sel = m.spec?.selector?.matchLabels ?? {};
    const tmpl = m.spec?.template?.metadata?.labels ?? {};
    if (!Object.keys(sel).length) errs.push("spec.selector: Required value");
    else if (!Object.entries(sel).every(([k, v]) => tmpl[k] === v)) errs.push("spec.template.metadata.labels: Invalid value: `selector` does not match template `labels`");
  }
  if (m.kind === "Pod" && !(m.spec?.containers ?? []).length) errs.push("spec.containers: Required value");
  if (m.kind === "Service" && !(m.spec?.ports ?? []).length) errs.push("spec.ports: Required value");
  return errs;
}
