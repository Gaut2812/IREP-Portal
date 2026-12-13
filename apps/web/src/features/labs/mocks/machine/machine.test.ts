/** The mock machine behaves like a small Ubuntu box, so screens and checks built on it meet real behaviour. */
import { describe, expect, it } from "vitest";
import { Cluster } from "../../api/schemas";
import { advanceMockClock } from "../clock";
import { runCheck } from "./checks";
import { FsError, MockFs, normalize, ROOT } from "./fs";
import { HOME, MockMachine } from "./machine";
import { TerminalSession } from "./terminal";

const linux = () => new MockMachine("linux");
const dk = () => new MockMachine("docker_k8s");
const out = (m: MockMachine, line: string, o?: { user?: string; cwd?: string }) => m.run(line, { cwd: HOME, ...o }).out;

describe("filesystem", () => {
  it("normalises paths, ~ and ..", () => {
    expect(normalize("/home/priya", "../x/./y", "/home/priya")).toBe("/home/x/y");
    expect(normalize("/tmp", "~/notes.md", "/home/priya")).toBe("/home/priya/notes.md");
    expect(normalize("/", "../../..", "/root")).toBe("/");
  });

  it("enforces permission bits and refuses to remove a full folder", () => {
    const fs = new MockFs();
    fs.mkdir("/data", ROOT);
    fs.write("/data/secret", "x", ROOT, { mode: 0o600 });
    expect(() => fs.read("/data/secret", { user: "priya", groups: ["priya"] })).toThrow(FsError);
    expect(fs.read("/data/secret")).toBe("x");
    expect(() => fs.remove("/data")).toThrow(expect.objectContaining({ code: "ENOTEMPTY" }));
    fs.remove("/data", ROOT, { recursive: true });
    expect(fs.exists("/data")).toBe(false);
  });
});

describe("shell", () => {
  it("runs pipes, redirects, && || and $?", () => {
    const m = linux();
    expect(out(m, "echo b > f.txt; echo a >> f.txt; sort f.txt | head -n 1")).toBe("a\n");
    expect(out(m, "false || echo fallback")).toBe("fallback\n");
    expect(out(m, "false && echo never")).toBe("");
    expect(out(m, "grep -c a < f.txt")).toBe("1\n");
    expect(out(m, 'X=hello; echo "$X world" $?')).toBe("hello world 0\n");
    expect(out(m, 'echo "a #b" # comment')).toBe("a #b\n");
    expect(m.run("bash -c 'exit 4'; echo $?").out).toBe("4\n");
  });

  it("reports unknown commands with exit 127", () => {
    const r = linux().run("frobnicate");
    expect(r.code).toBe(127);
    expect(r.err).toContain("command not found");
  });

  it("needs sudo for system changes, and sudo works for a sudo-group member", () => {
    const m = linux();
    expect(m.run("useradd -m ravi").code).not.toBe(0);
    expect(m.run("sudo useradd -m ravi").code).toBe(0);
    expect(m.system.users.has("ravi")).toBe(true);
    expect(m.fs.isDir("/home/ravi")).toBe(true);
    expect(m.run("sudo usermod -aG sudo ravi").code).toBe(0);
    expect(m.system.inGroup("ravi", "sudo")).toBe(true);
  });

  it("runs executable scripts and honours test / [", () => {
    const m = linux();
    m.fs.write(`${HOME}/s.sh`, "echo one\nexit 3\necho two\n", m.system.actor("priya"));
    expect(m.run("./s.sh", { cwd: HOME }).code).not.toBe(0);   // not executable yet: permission denied
    m.run("chmod +x s.sh", { cwd: HOME });
    const r = m.run("./s.sh", { cwd: HOME });
    expect(r.out).toBe("one\n");
    expect(r.code).toBe(3);
    expect(m.run("[ -f s.sh ]", { cwd: HOME }).code).toBe(0);
    expect(m.run("test -d s.sh", { cwd: HOME }).code).toBe(1);
  });
});

describe("linux commands", () => {
  it("lists, copies, moves and changes modes", () => {
    const m = linux();
    m.run("mkdir -p a/b && touch a/b/c && cp -r a z && mv z/b z/q", { cwd: HOME });
    expect(m.fs.exists(`${HOME}/z/q/c`)).toBe(true);
    m.run("chmod 640 a/b/c", { cwd: HOME });
    expect(out(m, "ls -l a/b")).toMatch(/-rw-r-----/);
  });

  it("installs and starts services as root", () => {
    const m = linux();
    expect(m.run("apt install -y nginx").code).not.toBe(0);
    expect(m.run("sudo apt install -y nginx").code).toBe(0);
    expect(m.run("systemctl is-active nginx").out).toBe("active\n");
    expect(m.httpGet("http://localhost")?.status).toBe(200);
    m.run("sudo systemctl stop nginx");
    expect(m.httpGet("http://localhost")).toBeNull();
  });
});

describe("docker", () => {
  it("pulls, runs with a published port and serves it", () => {
    const m = dk();
    expect(m.run("docker run -d --name site -p 8080:80 nginx:1.27").code).toBe(0);
    expect(out(m, "docker ps")).toContain("site");
    expect(m.httpGet("http://localhost:8080")?.status).toBe(200);
    expect(m.run("docker run -d --name site -p 8081:80 nginx:1.27").code).not.toBe(0);   // name clash
    expect(m.run("docker pull nosuch/image:1").code).not.toBe(0);
  });

  it("builds from the Dockerfile in the starter project", () => {
    const m = dk();
    expect(m.run("docker build -t shop-app:v1 .", { cwd: `${HOME}/shop-app` }).code).toBe(0);
    expect(out(m, "docker images")).toContain("shop-app");
  });

  it("is absent from the Linux lab", () => {
    expect(linux().run("docker ps").code).toBe(127);
  });
});

describe("kubernetes", () => {
  it("starts pods after a few seconds and exposes a NodePort", () => {
    const m = dk();
    m.run("kubectl create deployment web --image=nginx:1.27 --replicas=2");
    expect(out(m, "kubectl get pods")).toContain("ContainerCreating");
    advanceMockClock(3000);
    expect(out(m, "kubectl get pods")).toContain("Running");
    m.run("kubectl expose deployment web --type=NodePort --port=80");
    expect(out(m, "kubectl get svc web")).toContain("30080");
    expect(m.httpGet("http://localhost:30080")?.status).toBe(200);
  });

  it("gives ImagePullBackOff for an unknown image", () => {
    const m = dk();
    m.run("kubectl create deployment bad --image=nosuch:9");
    advanceMockClock(3000);
    expect(out(m, "kubectl get pods")).toContain("ImagePullBackOff");
  });

  it("validates YAML with line numbers", () => {
    const errors = dk().cluster!.validate("apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: x\nspec:\n  template:\n    spec:\n      containers:\n        - name: c\n");
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((e) => e.line >= 1)).toBe(true);
  });

  it("describes the cluster in the contract's shape", () => {
    const m = dk();
    expect(m.run("kubectl apply -f k8s/deploy.yaml", { cwd: HOME }).code).toBe(0);
    m.run("kubectl apply -f k8s/service.yaml", { cwd: HOME });
    advanceMockClock(3000);
    const parsed = Cluster.safeParse(m.cluster!.toApi());
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });
});

describe("checks", () => {
  const c = (type: Parameters<typeof runCheck>[1]["type"], params: Record<string, string>, script?: string) => ({ type, params, script });

  it("fails before the work and passes after it (Linux)", () => {
    const m = linux();
    const checks = [
      c("user_exists", { user: "ravi" }),
      c("user_in_group", { user: "ravi", group: "devs" }),
      c("file_exists", { path: "/srv/app/readme" }),
      c("file_contains", { path: "/srv/app/readme", text: "hello" }),
      c("file_permissions", { path: "/srv/app/readme", mode: "640", owner: "ravi" }),
      c("service_running", { service: "nginx" }),
      c("service_enabled", { service: "nginx" }),
      c("port_listening", { port: "80" }),
      c("http_ok", { url: "http://localhost/" }),
      c("script", {}, "test -d /srv/app\nexit 0"),
    ];
    expect(checks.map((k) => runCheck(m, k).status)).toEqual(checks.map(() => "fail"));
    for (const line of [
      "sudo groupadd devs", "sudo useradd -m -G devs ravi", "sudo mkdir -p /srv/app",
      "sudo bash -c 'echo hello > /srv/app/readme'", "sudo chown ravi /srv/app/readme", "sudo chmod 640 /srv/app/readme",
      "sudo apt install -y nginx", "sudo systemctl enable nginx",
    ]) expect(m.run(line).code, line).toBe(0);
    expect(checks.map((k) => [k.type, runCheck(m, k).status])).toEqual(checks.map((k) => [k.type, "pass"]));
  });

  it("fails before the work and passes after it (Docker and Kubernetes)", () => {
    const m = dk();
    const checks = [
      c("docker_image_exists", { image: "web:1" }),
      c("docker_container_running", { name: "site" }),
      c("k8s_deployment_replicas", { name: "web", replicas: "3" }),
      c("k8s_deployment_image", { name: "web", image: "nginx:1.27" }),
      c("k8s_service_port", { name: "web", type: "NodePort", port: "80" }),
      c("k8s_probe_present", { name: "web", probe: "readiness" }),
    ];
    expect(checks.map((k) => runCheck(m, k).status)).toEqual(checks.map(() => "fail"));
    m.fs.mkdir(`${HOME}/web`, m.system.actor("priya"));
    m.fs.write(`${HOME}/web/Dockerfile`, "FROM nginx:1.27\n", m.system.actor("priya"));
    m.run("docker build -t web:1 .", { cwd: `${HOME}/web` });
    m.run("docker run -d --name site web:1");
    m.fs.write(`${HOME}/d.yaml`, PROBED, m.system.actor("priya"));
    m.run("kubectl apply -f d.yaml", { cwd: HOME });
    m.run("kubectl expose deployment web --type=NodePort --port=80");
    advanceMockClock(3000);
    expect(checks.map((k) => [k.type, runCheck(m, k).status])).toEqual(checks.map((k) => [k.type, "pass"]));
  });

  it("reports a broken check as an error, not a fail", () => {
    expect(runCheck(linux(), c("user_exists", {})).status).toBe("error");
    expect(runCheck(linux(), c("docker_image_exists", { image: "x" })).status).toBe("error");
  });
});

describe("terminal", () => {
  it("echoes typing, runs on Enter and recalls history", () => {
    const t = new TerminalSession(linux());
    expect(t.banner()).toContain("priya@");
    expect(t.input("echo hi")).toBe("echo hi");
    expect(t.input("\r")).toContain("hi\r\n");
    const back = t.input("\x1b[A");
    expect(back).toContain("echo hi");
  });

  it("clears the line on Ctrl+C and completes file names with Tab", () => {
    const m = linux();
    const t = new TerminalSession(m);
    t.input("cd ~\r");
    expect(t.input("cat not")).toBe("cat not");
    expect(t.input("\t")).toContain("es.md");
    expect(t.input("\x03")).toContain("^C");
  });

  it("shows # for root after sudo -i", () => {
    const t = new TerminalSession(linux());
    expect(t.input("sudo -i\r")).toMatch(/# $/);
  });
});

describe("UI reference transcripts", () => {
  const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

  it("p4 Linux: os-release, the practice script, the cron service", () => {
    const m = linux();
    expect(out(m, "cat /etc/os-release | head -2")).toBe('PRETTY_NAME="Ubuntu 24.04.1 LTS"\nNAME="Ubuntu"\n');
    const r = m.run("chmod +x practice.sh && ./practice.sh", { cwd: HOME });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/^Backing up projects\/ to \/tmp\/backup-\d{4}-\d{2}-\d{2}\.tar\.gz\nDone: 3 files, \d+ KB\n$/);
    const status = strip(m.run("sudo systemctl status cron --no-pager").out);
    expect(status).toContain("cron.service - Regular background program processing daemon");
    expect(status).toContain("Loaded: loaded (/usr/lib/systemd/system/cron.service; enabled");
    expect(status).toContain("Active: active (running) since");
  });

  it("p5 Docker & K8s: build, run, curl /health, apply a folder, pods", () => {
    const m = dk();
    const app = `${HOME}/shop-app`;
    const build = m.run("docker build -t shop-app:v1 .", { cwd: app });
    expect(build.out).toBe("[+] Building 8.2s (9/9) FINISHED\n => naming to docker.io/library/shop-app:v1\n");
    expect(m.run("docker run -d -p 8080:5000 --name shop shop-app:v1", { cwd: app }).out).toMatch(/^[0-9a-f]{64}\n$/);
    expect(m.run("curl -s localhost:8080/health", { cwd: app }).out).toBe('{"status": "ok"}\n');
    expect(m.run("kubectl apply -f ../k8s/", { cwd: app }).out).toBe("deployment.apps/shop created\nservice/shop created\n");
    const pods = m.run("kubectl get pods", { cwd: app }).out;
    expect(pods).toMatch(/^NAME\s+READY\s+STATUS\s+RESTARTS\s+AGE\n/);
    expect(pods).toMatch(/shop-[0-9a-f]+-[0-9a-z]{5}\s+0\/1\s+ContainerCreating/);
    advanceMockClock(9000);
    expect(m.run("kubectl get pods").out).not.toContain("ImagePullBackOff");   // k3s sees images built with Docker
  });

  it("p8 and p10: create with --replicas, get svc shows kubernetes, expose", () => {
    const m = dk();
    expect(m.run("kubectl create deployment web --image=nginx:1.27 --replicas=3").out).toBe("deployment.apps/web created\n");
    expect(m.run("kubectl get svc").out).toMatch(/kubernetes\s+ClusterIP\s+10\.43\.0\.1\s+.*443\/TCP/);
    expect(m.run("kubectl expose deployment web --type=NodePort --port=80").out).toBe("service/web exposed\n");
  });

  it("p11 task 4: a sudoers rule for the devs group passes the trainer's script", () => {
    const m = linux();
    const task4 = { type: "script" as const, params: {}, script: 'sudo -l -U ravi | grep -q "systemctl restart nginx"' };
    for (const line of ["mkdir -p /srv/project", "groupadd devs", "useradd -m ravi", "usermod -aG devs ravi"]) m.run(line, { user: "root" });
    expect(runCheck(m, task4).status).toBe("fail");
    expect(m.run("echo '%devs ALL=(root) /usr/bin/systemctl restart nginx' | sudo tee /etc/sudoers.d/devs").code).toBe(0);
    expect(m.run("sudo -l -U ravi").out).toContain("(root) /usr/bin/systemctl restart nginx");
    expect(runCheck(m, task4).status).toBe("pass");
    m.run("sudo apt install -y nginx");
    expect(m.run("sudo systemctl restart nginx", { user: "ravi" }).code).toBe(0);
    expect(m.run("sudo systemctl stop nginx", { user: "ravi" }).err).toContain("not allowed to execute");
  });

  it("p11 tasks 1 and 3: home folder and a setgid mode", () => {
    const m = linux();
    m.run("groupadd devs; mkdir -p /srv/project", { user: "root" });
    expect(runCheck(m, { type: "user_exists", params: { user: "ravi", home: "/home/ravi" } }).status).toBe("fail");
    m.run("useradd -m ravi; chgrp devs /srv/project; chmod 2770 /srv/project", { user: "root" });
    expect(runCheck(m, { type: "user_exists", params: { user: "ravi", home: "/home/ravi" } }).status).toBe("pass");
    expect(runCheck(m, { type: "file_permissions", params: { path: "/srv/project", group: "devs", mode: "2770" } }).status).toBe("pass");
    expect(m.run("ls -ld /srv/project").out).toMatch(/^drwxrws---/);
  });
});

describe("command substitution", () => {
  it("expands $(...) when its part of the line runs, and only once", () => {
    const m = linux();
    expect(out(m, 'echo "today is $(date +%F)"')).toMatch(/^today is \d{4}-\d{2}-\d{2}\n$/);
    expect(out(m, "touch a; echo $(ls a)")).toBe("a\n");
    expect(out(m, "echo x >> n.txt; echo $(cat n.txt | wc -l)")).toBe("1\n");
  });
});

const PROBED = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3
  selector:
    matchLabels: { app: web }
  template:
    metadata:
      labels: { app: web }
    spec:
      containers:
        - name: nginx
          image: nginx:1.27
          readinessProbe:
            httpGet: { path: /, port: 80 }
`;
