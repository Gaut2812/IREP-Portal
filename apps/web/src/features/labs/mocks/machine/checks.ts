/**
 * Assessment check evaluators against the mock machine's real state (plan v1.5 §5.4). The real checker
 * service (§11.2) runs the same check types inside the lab container; these keep the mock honest.
 * They run only in the mock layer, never in a student's production bundle.
 */
import type { components } from "../../api/types.gen";
import { applyMode } from "./commands-linux";
import { imageKey } from "./docker";
import { normalize } from "./fs";
import type { MockMachine } from "./machine";
import { execLine, newShell } from "./shell";

type CheckType = components["schemas"]["CheckType"];
export interface CheckOutcome { status: "pass" | "fail" | "error"; detail?: string }

const pass = (): CheckOutcome => ({ status: "pass" });
const failed = (detail: string): CheckOutcome => ({ status: "fail", detail });
const broken = (detail: string): CheckOutcome => ({ status: "error", detail });

export function runCheck(m: MockMachine, check: { type: CheckType; params: Record<string, string>; script?: string }): CheckOutcome {
  const p = check.params;
  const need = (...names: string[]) => names.find((n) => !p[n]);
  const missing = check.type === "script" ? undefined : need(...REQUIRED[check.type]);
  if (missing) return broken(`check parameter "${missing}" is missing`);
  const path = (x: string) => normalize("/", x, `/home/${m.user}`);

  switch (check.type) {
    case "script": {
      // Pass = exit 0. Lines run in one root shell with `set -e` semantics: the first failing line fails the check.
      const lines = (check.script ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
      if (!lines.length) return broken("no script");
      const sh = newShell(m, "root");
      sh.cwd = "/root";
      for (const line of lines) {
        const exit = /^exit\s+(\d+)$/.exec(line);
        if (exit) return exit[1] === "0" ? pass() : failed(`script exited with ${exit[1]}`);
        const r = execLine(m, sh, line);
        if (r.code !== 0) return failed(`script exited with ${r.code}`);
      }
      return pass();
    }
    case "user_exists": {
      const u = m.system.users.get(p.user);
      if (!u) return failed(`no user ${p.user}`);
      if (p.home && (u.home !== p.home || !m.fs.isDir(p.home))) return failed(`${p.user} has no home folder ${p.home}`);
      return pass();
    }
    case "user_in_group":
      if (!m.system.users.has(p.user)) return failed(`no user ${p.user}`);
      return m.system.inGroup(p.user, p.group) ? pass() : failed(`${p.user} is not in ${p.group}`);
    case "file_exists":
      return m.fs.exists(path(p.path)) ? pass() : failed(`${p.path} not found`);
    case "file_contains": {
      const n = m.fs.stat(path(p.path));
      if (!n || n.type !== "file") return failed(`${p.path} not found`);
      return n.content.includes(p.text) ? pass() : failed(`${p.path} does not contain the text`);
    }
    case "file_permissions": {
      const n = m.fs.stat(path(p.path));
      if (!n) return failed(`${p.path} not found`);
      const want = applyMode(0, p.mode);
      if (want === null) return broken(`bad mode ${p.mode}`);
      const ownerOk = !p.owner || n.owner === p.owner;
      const groupOk = !p.group || n.group === p.group;
      return (n.mode & 0o7777) === want && ownerOk && groupOk ? pass() : failed(`${p.path} is ${(n.mode & 0o777).toString(8)} ${n.owner}:${n.group}`);
    }
    case "service_running":
      return m.system.services.get(p.service)?.active ? pass() : failed(`${p.service} is not running`);
    case "service_enabled":
      return m.system.services.get(p.service)?.enabled ? pass() : failed(`${p.service} is not enabled`);
    case "port_listening":
      return m.listening().has(Number(p.port)) ? pass() : failed(`nothing listens on ${p.port}`);
    case "http_ok": {
      const r = m.httpGet(p.url);
      return r && r.status >= 200 && r.status < 300 ? pass() : failed(r ? `HTTP ${r.status}` : "connection refused");
    }
    case "docker_image_exists":
      if (!m.docker) return broken("this lab has no Docker");
      return m.docker.images.has(imageKey(p.image)) ? pass() : failed(`no image ${p.image}`);
    case "docker_container_running":
      if (!m.docker) return broken("this lab has no Docker");
      return m.docker.containers.get(p.name)?.status === "running" ? pass() : failed(`container ${p.name} is not running`);
    case "k8s_deployment_replicas": {
      if (!m.cluster) return broken("this lab has no Kubernetes");
      const d = m.cluster.deployment(p.name, p.namespace ?? "default");
      if (!d) return failed(`no deployment ${p.name}`);
      const ready = m.cluster.readyReplicas(d);
      return ready === Number(p.replicas) && d.replicas === Number(p.replicas) ? pass() : failed(`${ready}/${d.replicas} ready`);
    }
    case "k8s_deployment_image": {
      if (!m.cluster) return broken("this lab has no Kubernetes");
      const d = m.cluster.deployment(p.name, p.namespace ?? "default");
      if (!d) return failed(`no deployment ${p.name}`);
      return d.containers.some((c) => imageKey(c.image) === imageKey(p.image)) ? pass() : failed(`image is ${d.containers[0]?.image}`);
    }
    case "k8s_service_port": {
      if (!m.cluster) return broken("this lab has no Kubernetes");
      const s = m.cluster.service(p.name, p.namespace ?? "default");
      if (!s) return failed(`no service ${p.name}`);
      if (p.type && s.type !== p.type) return failed(`service type is ${s.type}`);
      const port = s.ports.find((x) => (!p.port || x.port === Number(p.port)) && (!p.nodePort || x.nodePort === Number(p.nodePort)));
      if (!port) return failed("port does not match");
      return m.cluster.endpoints(s).length ? pass() : failed("the service has no ready pods behind it");
    }
    case "k8s_probe_present": {
      if (!m.cluster) return broken("this lab has no Kubernetes");
      const d = m.cluster.deployment(p.name, p.namespace ?? "default");
      if (!d) return failed(`no deployment ${p.name}`);
      const kind = (p.probe ?? "readiness") as "readiness" | "liveness" | "startup";
      return d.containers.some((c) => c.probes.includes(kind)) ? pass() : failed(`no ${kind} probe`);
    }
  }
}

const REQUIRED: Record<Exclude<CheckType, "script">, string[]> = {
  user_exists: ["user"], user_in_group: ["user", "group"], file_exists: ["path"], file_contains: ["path", "text"],
  file_permissions: ["path", "mode"], service_running: ["service"], service_enabled: ["service"], port_listening: ["port"],
  http_ok: ["url"], docker_image_exists: ["image"], docker_container_running: ["name"],
  k8s_deployment_replicas: ["name", "replicas"], k8s_deployment_image: ["name", "image"], k8s_service_port: ["name"], k8s_probe_present: ["name"],
};
