/**
 * Assessment check evaluators against the mock machine's real state (plan v1.5 §5.4). The real checker
 * service (§11.2) runs the same check types inside the lab container; these keep the mock honest.
 * They run only in the mock layer, never in a student's production bundle.
 */
import type { components } from "../../api/types.gen";
import { awsPolicyArn, type MockCloud } from "./cloud";
import { applyMode } from "./commands-linux";
import { imageKey } from "./docker";
import { normalize } from "./fs";
import type { MockMachine } from "./machine";
import { execLine, newShell } from "./shell";

type CheckType = components["schemas"]["CheckType"];
export interface CheckOutcome {
  status: "pass" | "fail" | "error";
  /** For the trainer's test run and logs. */
  detail?: string;
  /** What the student sees instead of the task's fail message (notebook checks know why a task failed). */
  message?: string;
  /** Part of the points for a fail (nb_metric between its zero and pass values), 0 to 1. */
  fraction?: number;
  metric?: { name: string; value: number; target: number };
}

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
    case "file_exists": {
      if (!m.fs.exists(path(p.path))) return failed(`${p.path} not found`);
      const n = m.fs.stat(path(p.path));
      const maxMb = Number(p.maxMb);
      if (p.maxMb && n?.type === "file" && n.content.length > maxMb * 1_000_000) return failed(`${p.path} is over ${p.maxMb} MB`);
      return pass();
    }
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
    // Cloud checks read the lab's cloud (plan §2.2), as the real checker asks the emulator's API.
    case "aws_s3_bucket_exists":
    case "aws_s3_public_access_blocked":
    case "aws_s3_bucket_setting":
    case "aws_s3_lifecycle_rule":
    case "aws_iam_user_policy":
    case "aws_lambda_invoke":
    case "aws_dynamodb_table":
    case "aws_resource_count":
      return m.cloud ? cloudCheck(m.cloud, check.type, p) : broken("this lab has no cloud");
    // Notebook checks run the saved notebook in a fresh kernel first (`notebook-checks.ts`, async). Here they
    // report a broken check: "Could not check", never a pass.
    default:
      return broken(`the mock lab cannot run ${check.type} checks yet`);
  }
}

function cloudCheck(c: MockCloud, type: CheckType, p: Record<string, string>): CheckOutcome {
  const bucket = p.bucket ? c.buckets.get(p.bucket) : undefined;
  if (type.startsWith("aws_s3_") && !bucket) return failed(`no bucket ${p.bucket}`);
  switch (type) {
    case "aws_s3_bucket_exists":
      return pass();
    case "aws_s3_public_access_blocked": {
      const b = bucket!.publicAccessBlock;
      const off = b ? (["BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets"] as const).filter((k) => !b[k]) : ["all four settings"];
      if (off.length) return failed(`public access block is off: ${off.join(", ")}`);
      return c.isPublic(bucket!) ? failed(`${p.bucket} is still public`) : pass();
    }
    case "aws_s3_bucket_setting": {
      if (p.versioning && (bucket!.versioning ?? "Off") !== p.versioning) return failed(`versioning is ${bucket!.versioning ?? "off"}`);
      if (p.encryption && bucket!.encryption !== p.encryption) return failed(`default encryption is ${bucket!.encryption ?? "not set"}`);
      if (p.website && (bucket!.website ? "on" : "off") !== p.website) return failed(`website hosting is ${bucket!.website ? "on" : "off"}`);
      return pass();
    }
    case "aws_s3_lifecycle_rule": {
      const hit = (bucket!.lifecycle ?? []).some((r) => r.Status === "Enabled" && r.Transitions.some((t) => t.StorageClass === p.storageClass && t.Days === Number(p.days)));
      return hit ? pass() : failed(`no enabled rule moving objects to ${p.storageClass} after ${p.days} days`);
    }
    case "aws_iam_user_policy": {
      if (!c.users.has(p.user)) return failed(`no user ${p.user}`);
      if (p.deny) {
        const arn = p.deny.startsWith("arn:") ? p.deny : awsPolicyArn(p.deny);
        if (c.user(p.user).attached.has(arn)) return failed(`${p.user} still has ${p.deny}`);
        if (p.deny === "AdministratorAccess" && c.isAdmin(p.user)) return failed(`${p.user} can still do everything`);
      }
      // "can only do this": the allowed call works, and a write or another bucket does not (simulated calls)
      const [action, resource] = p.allow.trim().split(/\s+/);
      const sample = (r: string) => r.replace(/\*/g, "students-2026.csv");
      if (c.simulate(p.user, action, sample(resource ?? "*")) !== "allowed") return failed(`${action} on ${resource} is not allowed`);
      const service = action.split(":")[0];
      const other = "arn:aws:s3:::some-other-bucket/x.csv";
      if (c.simulate(p.user, action, other) === "allowed") return failed(`${action} is allowed on other resources too`);
      if (service === "s3" && c.simulate(p.user, "s3:PutObject", sample(resource ?? "*")) === "allowed") return failed(`${p.user} can also write to the bucket`);
      return pass();
    }
    case "aws_lambda_invoke": {
      if (!c.functions.has(p.function)) return failed(`no function ${p.function}`);
      const r = c.invoke(p.function);
      if (r.error) return failed(`the function failed: ${r.payload}`);
      return !p.contains || r.payload.includes(p.contains) ? pass() : failed(`the reply does not contain "${p.contains}"`);
    }
    case "aws_dynamodb_table": {
      const t = c.tables.get(p.table);
      if (!t) return failed(`no table ${p.table}`);
      return !p.key || t.hashKey === p.key ? pass() : failed(`the partition key is ${t.hashKey}`);
    }
    case "aws_resource_count": {
      const n = c.count(p.type);
      if (p.max !== undefined && p.max !== "" && n > Number(p.max)) return failed(`${n} ${p.type} (at most ${p.max})`);
      if (p.min && n < Number(p.min)) return failed(`${n} ${p.type} (at least ${p.min})`);
      return pass();
    }
    default:
      return broken(`unknown cloud check ${type}`);
  }
}

export const REQUIRED: Record<Exclude<CheckType, "script">, string[]> = {
  user_exists: ["user"], user_in_group: ["user", "group"], file_exists: ["path"], file_contains: ["path", "text"],
  file_permissions: ["path", "mode"], service_running: ["service"], service_enabled: ["service"], port_listening: ["port"],
  http_ok: ["url"], docker_image_exists: ["image"], docker_container_running: ["name"],
  k8s_deployment_replicas: ["name", "replicas"], k8s_deployment_image: ["name", "image"], k8s_service_port: ["name"], k8s_probe_present: ["name"],
  nb_variable: ["notebook", "expr"], nb_output_type: ["notebook", "mime"], nb_metric: ["predictions", "dataset", "metric", "pass", "zero"],
  nb_runs_clean: ["notebook"], aws_s3_bucket_exists: ["bucket"], aws_s3_public_access_blocked: ["bucket"], aws_s3_bucket_setting: ["bucket"],
  aws_s3_lifecycle_rule: ["bucket", "storageClass", "days"], aws_iam_user_policy: ["user", "allow"], aws_lambda_invoke: ["function"],
  aws_dynamodb_table: ["table"], aws_resource_count: ["type", "max"],
};
