/**
 * Short task names for the results view (UI reference p12: "Deployment web", "3 replicas", "NodePort 30080",
 * "Readiness probe"), worked out from each task's automatic check. A custom script falls back to the task text.
 */
import type { AssessmentTaskDef } from "../../api/schemas";

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const plain = (md: string) => md.replace(/[`*_]/g, "").trim();

export function taskShortLabel(t: AssessmentTaskDef): string {
  const p = t.check.params;
  switch (t.check.type) {
    case "k8s_deployment_image": return `Deployment ${p.name}`;
    case "k8s_deployment_replicas": return `${p.replicas} replicas`;
    case "k8s_service_port": return `${p.type ?? "Service"} ${p.nodePort ?? p.port ?? p.name}`;
    case "k8s_probe_present": return `${cap(p.probe ?? "")} probe`.trim();
    case "user_exists": return `User ${p.user}`;
    case "user_in_group": return `${p.user} in ${p.group}`;
    case "file_exists": return p.path;
    case "file_contains": return `${p.path} text`;
    case "file_permissions": return `${p.path} ${p.mode}`;
    case "service_running": return `${p.service} running`;
    case "service_enabled": return `${p.service} at boot`;
    case "port_listening": return `Port ${p.port}`;
    case "http_ok": return p.url;
    case "docker_image_exists": return `Image ${p.image}`;
    case "docker_container_running": return `Container ${p.name}`;
    default: {
      const text = plain(t.textMd);
      return text.length > 28 ? `${text.slice(0, 27)}…` : text;
    }
  }
}
