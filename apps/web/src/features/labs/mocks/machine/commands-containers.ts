/** docker, kubectl and helm for the mock Docker & Kubernetes machine. Output follows Docker 27 and kubectl 1.31. */
import { mockNow } from "../clock";
import type { DerivedPod, Deployment, Service } from "./cluster";
import { NODE_NAME } from "./cluster";
import { hexId, imageKey, parseImageRef } from "./docker";
import { opts } from "./commands-linux";
import { type Command, type Ctx, fail, fsFail, ok } from "./shell";

// ---------------------------------------------------------------- formatting

export function age(since: number): string {
  const s = Math.max(0, Math.floor((mockNow() - since) / 1000));
  if (s < 120) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 10) return `${m}m${s % 60}s`;
  if (m < 180) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

/** Columns padded like kubectl (3 spaces between). */
export function table(header: string[], rows: string[][]): string {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (cells: string[]) => cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i]))).join("   ").trimEnd();
  return `${[line(header), ...rows.map(line)].join("\n")}\n`;
}

const ago = (t: number) => {
  const a = age(t);
  return `${a.replace(/s$/, " seconds").replace(/m$/, " minutes").replace(/h$/, " hours").replace(/d$/, " days").replace(/m\d+s.*/, " minutes")} ago`;
};

// ---------------------------------------------------------------- docker

const docker: Command = (ctx) => {
  const d = ctx.m.docker;
  if (!d) return fail("bash: docker: command not found", 127);
  if (ctx.sh.user !== "root" && !ctx.m.system.inGroup(ctx.sh.user, "docker")) {
    return fail("permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock");
  }
  const sub = ctx.args[1];
  const args = ["docker", ...ctx.args.slice(2)];
  switch (sub) {
    case undefined: case "--help": case "help":
      return ok("Usage:  docker [OPTIONS] COMMAND\n\nCommon Commands:\n  run, ps, images, pull, build, logs, stop, start, rm, rmi, inspect, version\n");
    case "version": case "--version": case "-v":
      return ok("Docker version 27.3.1, build ce12230\n");
    case "ps": {
      const { flags } = opts(args);
      const list = [...d.containers.values()].filter((c) => flags.has("a") || c.status === "running");
      if (flags.has("q")) return ok(list.map((c) => c.id.slice(0, 12)).join("\n") + (list.length ? "\n" : ""));
      return ok(table(["CONTAINER ID", "IMAGE", "COMMAND", "CREATED", "STATUS", "PORTS", "NAMES"], list.map((c) => [
        c.id.slice(0, 12), c.image, `"${c.command.slice(0, 20)}…"`, ago(c.created),
        c.status === "running" ? `Up ${ago(c.created).replace(/ ago$/, "")}` : `Exited (0) ${ago(c.created)}`,
        c.ports.map((p) => `0.0.0.0:${p.host}->${p.container}/tcp`).join(", "), c.name,
      ])));
    }
    case "images": {
      const { flags } = opts(args);
      const list = [...d.images.values()];
      if (flags.has("q")) return ok(list.map((i) => i.id).join("\n") + (list.length ? "\n" : ""));
      return ok(table(["REPOSITORY", "TAG", "IMAGE ID", "CREATED", "SIZE"], list.map((i) => [i.repo, i.tag, i.id, ago(i.created), `${i.sizeMb}MB`])));
    }
    case "pull": {
      const ref = args[1];
      if (!ref) return fail('"docker pull" requires exactly 1 argument.');
      const { repo, tag } = parseImageRef(ref);
      if (!d.pull(ref)) return fail(`Error response from daemon: pull access denied for ${repo}, repository does not exist or may require 'docker login'`);
      return ok(`${tag}: Pulling from library/${repo}\nDigest: sha256:${hexId(`digest:${imageKey(ref)}`, 64)}\nStatus: Downloaded newer image for ${repo}:${tag}\ndocker.io/library/${repo}:${tag}\n`);
    }
    case "run": {
      const { flags, values, rest } = opts(args, ["name", "p", "publish", "e", "env", "v", "volume", "w"]);
      const portSpecs: string[] = [];
      for (let i = 2; i < ctx.args.length; i++) if (ctx.args[i] === "-p" || ctx.args[i] === "--publish") portSpecs.push(ctx.args[i + 1]);
        else if (ctx.args[i].startsWith("--publish=")) portSpecs.push(ctx.args[i].slice(10));
      const image = rest[0];
      if (!image) return fail('"docker run" requires at least 1 argument.');
      let out = "";
      if (!d.hasImage(image)) {
        const { repo, tag } = parseImageRef(image);
        if (!d.pull(image)) return fail(`Unable to find image '${repo}:${tag}' locally\ndocker: Error response from daemon: pull access denied for ${repo}, repository does not exist or may require 'docker login'.`, 125);
        out += `Unable to find image '${repo}:${tag}' locally\n${tag}: Pulling from library/${repo}\nStatus: Downloaded newer image for ${repo}:${tag}\n`;
      }
      const ports: Array<{ host: number; container: number }> = [];
      for (const spec of portSpecs) {
        const [h, c] = spec.split(":").map(Number);
        if (!h || !c) return fail(`docker: invalid port format: ${spec}`, 125);
        if (ctx.m.listening().has(h)) return fail(`docker: Error response from daemon: driver failed programming external connectivity on endpoint: Bind for 0.0.0.0:${h} failed: port is already allocated.`, 125);
        ports.push({ host: h, container: c });
      }
      if (values.name && d.containers.has(values.name)) return fail(`docker: Error response from daemon: Conflict. The container name "/${values.name}" is already in use by container "${d.containers.get(values.name)!.id}". You have to remove (or rename) that container to be able to reuse that name.`, 125);
      const c = d.run({ image, name: values.name, ports, detach: flags.has("d") || flags.has("detach") });
      if (flags.has("d") || flags.has("detach")) return ok(`${out}${c.id}\n`);
      const tip = c.status === "running" ? "\n(The container keeps running. Next time add -d to run it in the background; see it with docker ps.)\n" : "";
      return ok(`${out}${c.logs.join("\n")}\n${tip}`);
    }
    case "build": {
      const { values, rest } = opts(args, ["t", "tag", "f", "file"]);
      const tag = values.t ?? values.tag;
      const dir = ctx.abs(rest[0] ?? ".");
      const file = values.f ?? values.file ? ctx.abs(values.f ?? values.file) : `${dir}/Dockerfile`;
      if (!rest[0]) return fail('ERROR: "docker buildx build" requires exactly 1 argument.\nUsage:  docker buildx build [OPTIONS] PATH | URL | -');
      let text: string;
      try { text = ctx.m.fs.read(file, ctx.actor); } catch { return fail("ERROR: failed to solve: failed to read dockerfile: open Dockerfile: no such file or directory"); }
      const r = d.build(tag ?? `sha256-${Date.now()}`, text, (rel) => {
        try { return ctx.m.fs.read(`${dir}/${rel}`, ctx.actor); } catch { return undefined; }
      });
      if (!r.ok) return fail(`ERROR: ${r.error}`);
      // BuildKit's summary, as in the reference: steps = instructions + loading the definition and the context.
      const n = r.steps.length + 2;
      return ok(`[+] Building ${(0.1 + 0.9 * n).toFixed(1)}s (${n}/${n}) FINISHED\n => naming to docker.io/library/${tag ?? "<none>"}\n`);
    }
    case "logs": {
      const c = d.find(args[1] ?? "");
      return c ? ok(`${c.logs.join("\n")}\n`) : fail(`Error response from daemon: No such container: ${args[1] ?? ""}`);
    }
    case "stop": case "start": case "restart": case "kill": {
      const names = args.slice(1);
      if (!names.length) return fail(`"docker ${sub}" requires at least 1 argument.`);
      let out = "";
      for (const n of names) {
        const c = d.find(n);
        if (!c) return fail(`Error response from daemon: No such container: ${n}`);
        c.status = sub === "stop" || sub === "kill" ? "exited" : "running";
        out += `${n}\n`;
      }
      return ok(out);
    }
    case "rm": {
      const { flags, rest } = opts(args);
      let out = "";
      for (const n of rest) {
        const c = d.find(n);
        if (!c) return fail(`Error response from daemon: No such container: ${n}`);
        if (c.status === "running" && !flags.has("f")) return fail(`Error response from daemon: cannot remove container "/${c.name}": container is running: stop the container before removing or force remove`);
        d.containers.delete(c.name);
        out += `${n}\n`;
      }
      return ok(out);
    }
    case "rmi": {
      for (const ref of args.slice(1)) {
        const k = imageKey(ref);
        if (!d.images.has(k)) return fail(`Error response from daemon: No such image: ${ref}`);
        if ([...d.containers.values()].some((c) => imageKey(c.image) === k)) return fail(`Error response from daemon: conflict: unable to remove repository reference "${ref}" - container is using its referenced image`);
        d.images.delete(k);
      }
      return ok(`Untagged: ${args.slice(1).join("\nUntagged: ")}\n`);
    }
    case "inspect": {
      const c = d.find(args[1] ?? "");
      if (!c) return fail(`Error: No such object: ${args[1] ?? ""}`);
      return ok(`${JSON.stringify([{ Id: c.id, Name: `/${c.name}`, Config: { Image: c.image }, State: { Status: c.status, Running: c.status === "running" } }], null, 4)}\n`);
    }
    case "exec": case "compose": case "network": case "volume": case "login": case "push":
      return ok(`docker ${sub} is available in the real lab. The practice simulator supports run, ps, images, pull, build, logs, stop, start, rm, rmi and inspect.\n`);
    default:
      return fail(`docker: '${sub}' is not a docker command.\nSee 'docker --help'`);
  }
};

// ---------------------------------------------------------------- kubectl

const KIND_ALIASES: Record<string, string> = {
  po: "pod", pod: "pod", pods: "pod",
  deploy: "deployment", deployment: "deployment", deployments: "deployment", "deployment.apps": "deployment",
  svc: "service", service: "service", services: "service",
  rs: "replicaset", replicaset: "replicaset", replicasets: "replicaset",
  no: "node", node: "node", nodes: "node",
  ing: "ingress", ingress: "ingress", ingresses: "ingress",
  cm: "configmap", configmap: "configmap", configmaps: "configmap",
  ns: "namespace", namespace: "namespace", namespaces: "namespace",
  ev: "event", event: "event", events: "event",
  all: "all",
};

/** `deployment/web` or `deployment web` -> [kind, name]. */
function kindName(a: string[]): [string | undefined, string | undefined] {
  if (a[0]?.includes("/")) {
    const [k, n] = a[0].split("/", 2);
    return [KIND_ALIASES[k], n];
  }
  return [a[0] ? KIND_ALIASES[a[0]] : undefined, a[1]];
}

function podRow(p: DerivedPod, wide: boolean): string[] {
  const row = [p.name, `${p.ready ? 1 : 0}/1`, p.phase, String(p.restarts), age(p.created)];
  return wide ? [...row, p.ready ? `10.42.0.${(p.name.length * 7) % 200 + 10}` : "<none>", NODE_NAME] : row;
}

function svcPorts(s: Service): string {
  return s.ports.map((p) => `${p.port}${p.nodePort ? `:${p.nodePort}` : ""}/${p.protocol}`).join(",");
}

function getTable(ctx: Ctx, kind: string, name: string | undefined, ns: string | undefined, wide: boolean): { out: string; empty: boolean; missing?: string } {
  const c = ctx.m.cluster!;
  const byName = <T extends { name: string }>(xs: T[]) => (name ? xs.filter((x) => x.name === name) : xs);
  const nsOk = <T extends { namespace: string }>(x: T) => !ns || x.namespace === ns;
  const withNs = (rows: string[][], items: Array<{ namespace: string }>) => (ns ? rows : rows.map((r, i) => [items[i].namespace, ...r]));
  const nsHead = (h: string[]) => (ns ? h : ["NAMESPACE", ...h]);
  switch (kind) {
    case "pod": {
      const pods = byName(c.allPods().filter(nsOk));
      const head = ["NAME", "READY", "STATUS", "RESTARTS", "AGE", ...(wide ? ["IP", "NODE"] : [])];
      return { out: table(nsHead(head), withNs(pods.map((p) => podRow(p, wide)), pods)), empty: !pods.length, missing: name && !pods.length ? `pods "${name}"` : undefined };
    }
    case "deployment": {
      const ds = byName([...c.deployments.values()].filter(nsOk));
      const rows = ds.map((d) => {
        const ready = c.readyReplicas(d);
        return [d.name, `${ready}/${d.replicas}`, String(d.replicas), String(ready), age(d.created), ...(wide ? [d.containers.map((x) => x.name).join(","), d.containers.map((x) => x.image).join(","), Object.entries(d.selector).map(([k, v]) => `${k}=${v}`).join(",")] : [])];
      });
      return { out: table(nsHead(["NAME", "READY", "UP-TO-DATE", "AVAILABLE", "AGE", ...(wide ? ["CONTAINERS", "IMAGES", "SELECTOR"] : [])]), withNs(rows, ds)), empty: !ds.length, missing: name && !ds.length ? `deployments.apps "${name}"` : undefined };
    }
    case "replicaset": {
      const rs = [...c.deployments.values()].filter(nsOk).flatMap((d) => d.replicaSets.map((r, i) => ({ d, r, current: i === d.replicaSets.length - 1, namespace: d.namespace, name: `${d.name}-${r.hash}` })));
      const list = byName(rs);
      const rows = list.map(({ d, r, current }) => [`${d.name}-${r.hash}`, String(current ? d.replicas : 0), String(current ? d.replicas : 0), String(current ? c.readyReplicas(d) : 0), age(r.created)]);
      return { out: table(nsHead(["NAME", "DESIRED", "CURRENT", "READY", "AGE"]), withNs(rows, list)), empty: !list.length, missing: name && !list.length ? `replicasets.apps "${name}"` : undefined };
    }
    case "service": {
      const ss = byName([...c.services.values()].filter(nsOk));
      const rows = ss.map((s) => [s.name, s.type, s.clusterIP, s.type === "LoadBalancer" ? "<pending>" : "<none>", svcPorts(s), age(s.created), ...(wide ? [Object.entries(s.selector).map(([k, v]) => `${k}=${v}`).join(",") || "<none>"] : [])]);
      return { out: table(nsHead(["NAME", "TYPE", "CLUSTER-IP", "EXTERNAL-IP", "PORT(S)", "AGE", ...(wide ? ["SELECTOR"] : [])]), withNs(rows, ss)), empty: !ss.length, missing: name && !ss.length ? `services "${name}"` : undefined };
    }
    case "ingress": {
      const gs = byName([...c.ingresses.values()].filter(nsOk));
      const rows = gs.map((g) => [g.name, "traefik", [...new Set(g.rules.map((r) => r.host))].join(","), "192.168.56.10", "80", age(g.created)]);
      return { out: table(nsHead(["NAME", "CLASS", "HOSTS", "ADDRESS", "PORTS", "AGE"]), withNs(rows, gs)), empty: !gs.length, missing: name && !gs.length ? `ingresses.networking.k8s.io "${name}"` : undefined };
    }
    case "configmap": {
      const cms = byName([...c.configMaps.values()].filter(nsOk));
      const rows = cms.map((m) => [m.name, String(Object.keys(m.data).length), age(m.created)]);
      return { out: table(nsHead(["NAME", "DATA", "AGE"]), withNs(rows, cms)), empty: !cms.length, missing: name && !cms.length ? `configmaps "${name}"` : undefined };
    }
    case "node":
      return { out: table(["NAME", "STATUS", "ROLES", "AGE", "VERSION"], [[NODE_NAME, "Ready", "control-plane,master", age(c.created), "v1.31.4+k3s1"]]), empty: false };
    case "namespace":
      return { out: table(["NAME", "STATUS", "AGE"], [...c.namespaces].map((n) => [n, "Active", age(c.created)])), empty: false };
    case "event": {
      const evs = c.events.slice(-30);
      return { out: table(["LAST SEEN", "TYPE", "REASON", "OBJECT", "MESSAGE"], evs.map((e) => [age(e.at), e.type, e.reason, e.object, e.message])), empty: !evs.length };
    }
    default:
      return { out: "", empty: true };
  }
}

function describeDeployment(ctx: Ctx, d: Deployment): string {
  const c = ctx.m.cluster!;
  const ready = c.readyReplicas(d);
  const rs = d.replicaSets[d.replicaSets.length - 1];
  const ctr = d.containers.map((x) => `   ${x.name}:\n    Image:      ${x.image}\n    Port:       ${x.ports.join(",") || "<none>"}/TCP\n${x.probes.map((p) => `    ${p[0].toUpperCase()}${p.slice(1)}:  http-get :80/ delay=0s timeout=1s period=10s\n`).join("")}`).join("");
  return `Name:                   ${d.name}\nNamespace:              ${d.namespace}\nLabels:                 ${Object.entries(d.labels).map(([k, v]) => `${k}=${v}`).join(",")}\nSelector:               ${Object.entries(d.selector).map(([k, v]) => `${k}=${v}`).join(",")}\nReplicas:               ${d.replicas} desired | ${d.replicas} updated | ${d.replicas} total | ${ready} available | ${d.replicas - ready} unavailable\nStrategyType:           RollingUpdate\nPod Template:\n  Containers:\n${ctr}NewReplicaSet:   ${d.name}-${rs.hash} (${d.replicas}/${d.replicas} replicas created)\n`;
}

const kubectl: Command = (ctx) => {
  const c = ctx.m.cluster;
  if (!c) return fail("bash: kubectl: command not found", 127);
  const { flags, values, rest } = opts(ctx.args, ["n", "namespace", "o", "output", "f", "filename", "image", "replicas", "port", "target-port", "type", "name", "c", "container", "tail"]);
  const allNs = flags.has("A") || flags.has("all-namespaces");
  const ns = allNs ? undefined : values.n ?? values.namespace ?? "default";
  const nsName = ns ?? "default";
  const output = values.o ?? values.output;
  const file = values.f ?? values.filename;
  const [verb, ...args] = rest;
  const result = (r: { ok: true; lines: string[] } | { ok: false; error: string }) => (r.ok ? ok(`${r.lines.join("\n")}\n`) : fail(r.error));

  switch (verb) {
    case undefined: case "help":
      return ok("kubectl controls the Kubernetes cluster manager.\n\nBasic Commands: create, expose, run, set, get, delete, apply, scale, logs, describe, rollout\n");
    case "version":
      return ok(`Client Version: v1.31.4+k3s1\nKustomize Version: v5.4.2${flags.has("client") ? "" : "\nServer Version: v1.31.4+k3s1"}\n`);
    case "cluster-info":
      return ok("Kubernetes control plane is running at https://127.0.0.1:6443\nCoreDNS is running at https://127.0.0.1:6443/api/v1/namespaces/kube-system/services/kube-dns:dns/proxy\n");
    case "get": {
      const kinds = (args[0] ?? "").split(",").filter(Boolean);
      if (!kinds.length) return fail("You must specify the type of resource to get. Use \"kubectl api-resources\" for a complete list of supported resources.");
      const expanded = kinds.flatMap((k) => (KIND_ALIASES[k] === "all" ? ["pod", "service", "deployment", "replicaset"] : [KIND_ALIASES[k] ?? k]));
      const name = args[1];
      if (output === "yaml" && name) {
        const kind = expanded[0];
        const obj = kind === "deployment" ? c.deployment(name, nsName) : kind === "service" ? c.service(name, nsName) : undefined;
        if (!obj) return fail(`Error from server (NotFound): ${kind}s "${name}" not found`);
        return ok(obj.manifest || `apiVersion: ${kind === "deployment" ? "apps/v1" : "v1"}\nkind: ${kind === "deployment" ? "Deployment" : "Service"}\nmetadata:\n  name: ${name}\n  namespace: ${nsName}\n`);
      }
      let out = "";
      let any = false;
      for (const k of expanded) {
        if (!KIND_ALIASES[k] && !["pod", "service", "deployment", "replicaset", "node", "namespace", "ingress", "configmap", "event"].includes(k)) {
          return fail(`error: the server doesn't have a resource type "${k}"`);
        }
        const t = getTable(ctx, k, name, ns, output === "wide");
        if (t.missing) return fail(`Error from server (NotFound): ${t.missing} not found`);
        if (output === "name") { out += t.out.split("\n").slice(1).filter(Boolean).map((l) => `${k}/${l.split(/\s+/)[ns ? 0 : 1]}`).join("\n") + "\n"; any = any || !t.empty; continue; }
        if (!t.empty) { out += (out ? "\n" : "") + t.out; any = true; }
      }
      return any ? ok(out) : ok(`No resources found in ${ns ?? "any"} namespace.\n`);
    }
    case "describe": {
      const [kind, name] = kindName(args);
      if (kind === "deployment" && name) {
        const d = c.deployment(name, nsName);
        return d ? ok(describeDeployment(ctx, d)) : fail(`Error from server (NotFound): deployments.apps "${name}" not found`);
      }
      if (kind === "service" && name) {
        const s = c.service(name, nsName);
        if (!s) return fail(`Error from server (NotFound): services "${name}" not found`);
        const eps = c.endpoints(s).map((p) => `10.42.0.${(p.name.length * 7) % 200 + 10}:${s.ports[0]?.targetPort}`).join(",");
        return ok(`Name:                     ${s.name}\nNamespace:                ${s.namespace}\nSelector:                 ${Object.entries(s.selector).map(([k, v]) => `${k}=${v}`).join(",")}\nType:                     ${s.type}\nIP:                       ${s.clusterIP}\n${s.ports.map((p) => `Port:                     <unset>  ${p.port}/${p.protocol}\nTargetPort:               ${p.targetPort}/${p.protocol}\n${p.nodePort ? `NodePort:                 <unset>  ${p.nodePort}/${p.protocol}\n` : ""}`).join("")}Endpoints:                ${eps || "<none>"}\n`);
      }
      if (kind === "pod" && name) {
        const p = c.allPods(nsName).find((x) => x.name === name);
        if (!p) return fail(`Error from server (NotFound): pods "${name}" not found`);
        return ok(`Name:             ${p.name}\nNamespace:        ${p.namespace}\nNode:             ${NODE_NAME}\nLabels:           ${Object.entries(p.labels).map(([k, v]) => `${k}=${v}`).join("\n                  ")}\nStatus:           ${p.phase === "Running" ? "Running" : "Pending"}\nContainers:\n  app:\n    Image:          ${p.image}\n    State:          ${p.phase === "Running" ? "Running" : `Waiting\n      Reason:       ${p.phase}`}\n    Ready:          ${p.ready ? "True" : "False"}\n`);
      }
      return fail(`error: describe needs a supported resource type and a name (deployment, service or pod)`);
    }
    case "apply": case "create": {
      if (verb === "create" && args[0] === "deployment") {
        if (!args[1]) return fail("error: exactly one NAME is required, got 0");
        if (!values.image) return fail("error: required flag(s) \"image\" not set");
        return result(c.createDeployment({ name: args[1], namespace: nsName, image: values.image, replicas: values.replicas ? Number(values.replicas) : undefined, port: values.port ? Number(values.port) : undefined }));
      }
      if (verb === "create" && (args[0] === "namespace" || args[0] === "ns")) {
        if (!args[1]) return fail("error: exactly one NAME is required, got 0");
        if (c.namespaces.has(args[1])) return fail(`Error from server (AlreadyExists): namespaces "${args[1]}" already exists`);
        c.namespaces.add(args[1]);
        return ok(`namespace/${args[1]} created\n`);
      }
      if (!file) return fail(`error: must specify one of -f and -k`);
      const path = ctx.abs(file);
      if (ctx.m.fs.isDir(path)) {
        // kubectl apply -f <folder>: every .yaml, .yml and .json file in it, in name order.
        const files = ctx.m.fs.list(path, ctx.actor).filter((f) => /\.(ya?ml|json)$/.test(f)).sort();
        if (!files.length) return fail(`error: no objects passed to ${verb}`);
        let out = "";
        for (const f of files) {
          const r = c.apply(ctx.m.fs.read(`${path}/${f}`, ctx.actor), `${file.replace(/\/$/, "")}/${f}`);
          if (!r.ok) return { out, err: `${r.error}\n`, code: 1 };
          out += r.lines.map((l) => `${l}\n`).join("");
        }
        return ok(out);
      }
      let text: string;
      try { text = ctx.m.fs.read(path, ctx.actor); } catch (e) { return fsFail("error: the path", `"${file}"`, e); }
      return result(c.apply(text, file));
    }
    case "run": {
      const name = args[0];
      if (!name || !values.image) return fail("error: required flag(s) \"image\" not set");
      return result(c.apply(`apiVersion: v1\nkind: Pod\nmetadata:\n  name: ${name}\n  namespace: ${nsName}\n  labels:\n    run: ${name}\nspec:\n  containers:\n  - name: ${name}\n    image: ${values.image}\n`, "-"));
    }
    case "scale": {
      const [kind, name] = kindName(args);
      if (kind !== "deployment" || !name) return fail("error: scale needs a deployment, e.g. kubectl scale deployment web --replicas=3");
      if (values.replicas === undefined) return fail("error: required flag(s) \"replicas\" not set");
      return result(c.scale(name, Number(values.replicas), nsName));
    }
    case "expose": {
      const [kind, name] = kindName(args);
      if (kind !== "deployment" || !name) return fail("error: expose needs a deployment, e.g. kubectl expose deployment web --port=80 --type=NodePort");
      if (!values.port) return fail("error: couldn't find port via --port flag or introspection");
      const type = (values.type ?? "ClusterIP") as Service["type"];
      if (!["ClusterIP", "NodePort", "LoadBalancer"].includes(type)) return fail(`The Service "${name}" is invalid: spec.type: Unsupported value: "${type}"`);
      return result(c.expose({ name, namespace: nsName, port: Number(values.port), targetPort: values["target-port"] ? Number(values["target-port"]) : undefined, type, serviceName: values.name }));
    }
    case "set": {
      if (args[0] !== "image") return fail("error: the practice simulator supports `kubectl set image` only");
      const [kind, name] = kindName(args.slice(1));
      const assign = args.slice(1).find((a) => a.includes("="));
      if (kind !== "deployment" || !name || !assign) return fail("error: usage: kubectl set image deployment/NAME CONTAINER=IMAGE");
      const [container, image] = assign.split("=");
      return result(c.setImage(name, container, image, nsName));
    }
    case "delete": {
      if (file) {
        let text: string;
        try { text = ctx.m.fs.read(ctx.abs(file), ctx.actor); } catch (e) { return fsFail("error: the path", `"${file}"`, e); }
        const out: string[] = [];
        for (const m of text.split(/^---$/m)) {
          const kind = /^kind:\s*(\w+)/m.exec(m)?.[1];
          const name = /^\s{2}name:\s*([\w.-]+)/m.exec(m)?.[1];
          if (kind && name) {
            const r = c.delete(kind.toLowerCase(), name, nsName);
            out.push(r.ok ? r.lines[0] : r.error);
          }
        }
        return ok(`${out.join("\n")}\n`);
      }
      const [kind, name] = kindName(args);
      if (!kind || !name) return fail("error: resource(s) were provided, but no name was specified");
      return result(c.delete(kind, name, nsName));
    }
    case "logs": {
      const [kind, name] = kindName(args);
      const target = kind === "deployment" && name ? c.deployment(name, nsName) && c.podsFor(c.deployment(name, nsName)!)[0]?.name : args[0];
      const pod = c.allPods(nsName).find((p) => p.name === target);
      if (!pod) return fail(`error: error from server (NotFound): pods "${args[0] ?? ""}" not found in namespace "${nsName}"`);
      if (!pod.ready) return fail(`Error from server (BadRequest): container "app" in pod "${pod.name}" is waiting to start: ${pod.phase}`);
      return ok(ctx.m.podLogs(pod.name).join("\n") + "\n");
    }
    case "rollout": {
      const [kind, name] = kindName(args.slice(1));
      if (args[0] !== "status" || kind !== "deployment" || !name) return fail("error: the practice simulator supports `kubectl rollout status deployment/NAME`");
      const d = c.deployment(name, nsName);
      if (!d) return fail(`Error from server (NotFound): deployments.apps "${name}" not found`);
      const ready = c.readyReplicas(d);
      return ready === d.replicas
        ? ok(`deployment "${name}" successfully rolled out\n`)
        : ok(`Waiting for deployment "${name}" rollout to finish: ${ready} of ${d.replicas} updated replicas are available...\n(run it again in a few seconds)\n`);
    }
    case "edit": case "exec": case "port-forward": case "attach": case "cp":
      return ok(`kubectl ${verb} is available in the real lab. Here, edit the YAML in the YAML tab and apply it with kubectl apply -f <file>.\n`);
    default:
      return fail(`error: unknown command "${verb}" for "kubectl"`);
  }
};

const helm: Command = (ctx) => {
  if (!ctx.m.cluster) return fail("bash: helm: command not found", 127);
  const sub = ctx.args[1];
  if (sub === "version") return ok('version.BuildInfo{Version:"v3.16.3", GoVersion:"go1.22.7"}\n');
  if (sub === "list" || sub === "ls") return ok("NAME\tNAMESPACE\tREVISION\tUPDATED\tSTATUS\tCHART\tAPP VERSION\n");
  if (sub === "repo" && ctx.args[2] === "list") return fail("Error: no repositories to show");
  return ok("helm charts need chart repositories on the internet, which the practice simulator does not have. The real lab has them.\n");
};

export const CONTAINER_COMMANDS: Record<string, Command> = { docker, kubectl, k: kubectl, helm };
