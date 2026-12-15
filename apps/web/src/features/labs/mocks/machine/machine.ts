/**
 * The mock lab machine (plan v1.5 §5.3): one per lab session, shared by every terminal, the file explorer,
 * the editor, the Cluster tab and the assessment checks, so they all see the same state.
 *
 * Linux: Ubuntu 24.04 with sudo and systemd services. Docker & Kubernetes: the same plus Docker and k3s.
 * AI Notebook and Cloud (plan AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md): the Linux machine with their starter files and,
 * for AI Notebook, the read-only datasets in /datasets; for Cloud, the mock cloud (`cloud.ts`) with `aws` and `terraform`.
 * Practice machines get the student's saved home folder; assessment machines start clean.
 */
import type { components } from "../../api/types.gen";
import { DAY, mockNow } from "../clock";
import { MockCluster, NODE_NAME } from "./cluster";
import { CONTAINER_COMMANDS } from "./commands-containers";
import { LINUX_COMMANDS } from "./commands-linux";
import { EXTRA_COMMANDS, NOTEBOOK_COMMANDS, SUDOERS } from "./commands-extra";
import { MockCloud } from "./cloud";
import { CLOUD_COMMANDS } from "./commands-cloud";
import { imageKey, MockDocker } from "./docker";
import { MockFs, ROOT } from "./fs";
import { type Command, execLine, newShell, type Result } from "./shell";
import { MockSystem } from "./system";
import { SMS_TEST, SMS_TRAIN } from "./sms-data";

type LabKind = components["schemas"]["LabKind"];

export const STUDENT = "priya";
export const HOME = `/home/${STUDENT}`;

const OS_RELEASE = `PRETTY_NAME="Ubuntu 24.04.1 LTS"
NAME="Ubuntu"
VERSION_ID="24.04"
VERSION="24.04.1 LTS (Noble Numbat)"
VERSION_CODENAME=noble
ID=ubuntu
ID_LIKE=debian
HOME_URL="https://www.ubuntu.com/"
`;

const BASHRC = `# ~/.bashrc
export PS1='\\u@\\h:\\w\\$ '
alias ll='ls -l'
`;

/** Files in a new student's home folder, by lab kind (as in the UI reference, p4 and p5). Relative to the home folder. */
export function defaultHome(kind: LabKind): Record<string, { content: string; mode?: number }> {
  if (kind === "ai_notebook") {
    return {
      ".bashrc": { content: BASHRC },
      "notes.md": { content: "# My notes\n\n- Datasets are read-only in /datasets. Save your own files in ~/.\n- Kernel ran out of memory? Restart it and use fewer features.\n" },
      [STARTER_NOTEBOOK]: { content: GETTING_STARTED_IPYNB },
    };
  }
  if (kind === "cloud") {
    return {
      ".bashrc": { content: BASHRC },
      "notes.md": { content: "# My notes\n\nThe cloud in this lab runs inside your machine (region ap-south-1). Nothing here costs money.\n\n  aws s3 mb s3://techzon-2027-site\n  aws s3 sync site/ s3://techzon-2027-site\n" },
      "site/index.html": { content: FEST_INDEX },
      "register/app.py": { content: REGISTER_PY },
      "main.tf": { content: FEST_TF },
    };
  }
  if (kind === "linux") {
    return {
      ".bashrc": { content: BASHRC },
      "notes.md": { content: "# My notes\n\n- `systemctl status cron` shows a service and whether it starts at boot.\n- Only ~/ is kept. Everything else resets when the lab stops.\n" },
      // Not executable yet: the reference's first step is `chmod +x practice.sh && ./practice.sh`.
      "practice.sh": { content: PRACTICE_SH },
      "projects/backup.sh": { content: "#!/usr/bin/env bash\n# Copy a folder to /tmp with today's date in its name.\nset -e\nSRC=${1:-$HOME/projects}\ncp -r \"$SRC\" /tmp/copy-$(date +%F)\necho \"Copied $SRC to /tmp/copy-$(date +%F)\"\n", mode: 0o755 },
      "projects/users.csv": { content: "username,full_name,group\nravi,Ravi Kumar,devs\nmeena,Meena S,devs\narun,Arun P,ops\n" },
    };
  }
  return {
    ".bashrc": { content: BASHRC },
    "notes.md": { content: "# My notes\n\nBuild:  docker build -t shop-app:v1 .\nRun:    docker run -d -p 8080:5000 --name shop shop-app:v1\nDeploy: kubectl apply -f ../k8s/\n" },
    "shop-app/Dockerfile": { content: "FROM python:3.12-slim\nWORKDIR /app\nCOPY requirements.txt .\nRUN pip install --no-cache-dir -r requirements.txt\nCOPY . .\nEXPOSE 5000\nCMD [\"python\", \"app.py\"]\n" },
    "shop-app/app.py": { content: SHOP_APP },
    "shop-app/requirements.txt": { content: "flask==3.0.3\n" },
    "k8s/deploy.yaml": { content: SHOP_DEPLOY },
    "k8s/service.yaml": { content: SHOP_SERVICE },
  };
}

/** The AI Notebook starter (plan §2.1): load the SMS data, look at it, train a baseline. */
const GETTING_STARTED_IPYNB = JSON.stringify({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: { kernelspec: { name: "python3", display_name: "Python 3", language: "python" }, language_info: { name: "python" } },
  cells: [
    { id: "intro", cell_type: "markdown", metadata: {}, source: "# Getting started: SMS spam\n\nLoad the data, look at the class balance and train a first model." },
    { id: "load", cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: "import pandas as pd\n\ndf = pd.read_csv(\"/datasets/sms-spam/train.csv\")\ndf.shape" },
    { id: "balance", cell_type: "code", metadata: { tags: ["balance"] }, execution_count: null, outputs: [], source: "df[\"label\"].value_counts().plot(kind=\"bar\", title=\"Class balance\")" },
    { id: "model", cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: "from sklearn.feature_extraction.text import TfidfVectorizer\nfrom sklearn.naive_bayes import MultinomialNB\nfrom sklearn.pipeline import make_pipeline\n\nmodel = make_pipeline(TfidfVectorizer(), MultinomialNB())\nmodel.fit(df[\"text\"], df[\"label\"])" },
  ],
}, null, 1) + "\n";

export const STARTER_NOTEBOOK = "notebooks/getting-started.ipynb";

/** Cells the notebook presets add to the starter (the states of plan §5.3 a student reaches by running them). */
export const PRESET_CELLS = {
  /** notebook-oom: about 640 MB more than the 1.5 GB lab has left. */
  oom: {
    id: "too-big", cell_type: "code", metadata: {}, execution_count: null, outputs: [],
    source: [
      "# Every message as 2,000 random features: far too big for this lab",
      "import numpy as np",
      "",
      "features = np.random.rand(40_000, 2_000)",
      "features.nbytes / 1e6",
    ].join("\n"),
  },
  /** notebook-kernel-slow: a training loop of about 80 s, printing as it goes. */
  slow: {
    id: "slow-train", cell_type: "code", metadata: {}, execution_count: null, outputs: [],
    source: [
      "# A bigger model: 8 epochs of about 10 s each",
      "import time",
      "",
      "for epoch in range(1, 9):",
      "    time.sleep(10)",
      '    print(f"epoch {epoch}/8 done")',
    ].join("\n"),
  },
} as const;

/** Adds `cell` at the end of the starter notebook unless it is there already (the home folder lives on). */
export function addStarterCell(m: MockMachine, cell: (typeof PRESET_CELLS)[keyof typeof PRESET_CELLS]): void {
  const path = `${HOME}/${STARTER_NOTEBOOK}`;
  const n = m.fs.stat(path);
  if (n?.type !== "file") return;
  const nb = JSON.parse(n.content) as { cells: { id?: string }[] };
  if (nb.cells.some((c) => c.id === cell.id)) return;
  nb.cells.push({ ...cell });
  m.fs.write(path, JSON.stringify(nb, null, 1) + "\n", m.system.actor(m.user));
}

/**
 * notebook-file-changed: what JupyterLab saved meanwhile (a note at the top), so the portal's next save meets a
 * different file and gets 409 CONFLICT.
 */
export function editedInJupyterLab(text: string): string {
  const nb = JSON.parse(text) as { cells: unknown[] };
  if (JSON.stringify(nb.cells[0] ?? "").includes("edited-in-jupyterlab")) return text;
  nb.cells.unshift({ id: "edited-in-jupyterlab", cell_type: "markdown", metadata: {}, source: "> Note added in JupyterLab." });
  return JSON.stringify(nb, null, 1) + "\n";
}

/** The Cloud practice starter (plan §2.2): the fest website and its Terraform. */
const FEST_INDEX = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Techzon 2027</title></head>
<body>
  <h1>Techzon 2027</h1>
  <p>The tech fest is on 14 and 15 February. Register below.</p>
</body>
</html>
`;
/** The fest's registration function (plan §2.2: Lambda "register" behind a function URL). */
const REGISTER_PY = `import json


def handler(event, context):
    # The real lab runs this; the mock lab returns the dict below as the reply.
    return {"statusCode": 200, "body": json.dumps({"message": "registered"})}
`;
const FEST_TF = `provider "aws" {
  region = "ap-south-1"
}

resource "aws_s3_bucket" "site" {
  bucket = "techzon-2027-site"
}

resource "aws_dynamodb_table" "registrations" {
  name         = "registrations"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "email"

  attribute {
    name = "email"
    type = "S"
  }
}
`;

const HOSTNAMES: Record<LabKind, string> = { linux: "irep-linux", docker_k8s: "irep-k8s", ai_notebook: "irep-notebook", cloud: "irep-cloud" };
const BASE_MEMORY_MB: Record<LabKind, number> = { linux: 310, docker_k8s: 820, ai_notebook: 940, cloud: 520 };

const PRACTICE_SH = `#!/usr/bin/env bash
# Back up ~/projects to /tmp. Change it, run it, break it: this lab is yours.
set -e
DEST=/tmp/backup-$(date +%F).tar.gz
echo "Backing up projects/ to $DEST"
tar -czf "$DEST" projects
echo "Done: $(tar -tzf "$DEST" | wc -l) files, $(du -k "$DEST" | cut -f1) KB"
`;

const SHOP_APP = `from flask import Flask

app = Flask(__name__)


@app.route("/")
def index():
    return "Shop app is running"


@app.route("/health")
def health():
    return {"status": "ok"}


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000)
`;

const SHOP_DEPLOY = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: shop
  labels:
    app: shop
spec:
  replicas: 2
  selector:
    matchLabels:
      app: shop
  template:
    metadata:
      labels:
        app: shop
    spec:
      containers:
      - name: shop
        image: shop-app:v1
        ports:
        - containerPort: 5000
`;

const SHOP_SERVICE = `apiVersion: v1
kind: Service
metadata:
  name: shop
spec:
  type: NodePort
  selector:
    app: shop
  ports:
  - port: 80
    targetPort: 5000
`;

/** The notebook an AI Notebook assessment opens with (plan §5.4): the brief's heading and an empty first cell. */
export const ASSESSMENT_NOTEBOOK = "spam.ipynb";
const ASSESSMENT_IPYNB = JSON.stringify({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: { kernelspec: { name: "python3", display_name: "Python 3", language: "python" }, language_info: { name: "python" } },
  cells: [
    { id: "brief", cell_type: "markdown", metadata: {}, source: "# Build a spam filter\n\nThe data is in `/datasets/sms-spam` (read-only). Save your files in your home folder." },
    { id: "start", cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: "import pandas as pd" },
  ],
}, null, 1) + "\n";

/** notebook-assessment-38min: Priya's notebook with tasks 1 and 2 done (the plan's S6 moment). */
export const ASSESSMENT_38MIN_CELLS = [
  { id: "load", cell_type: "code", metadata: {}, execution_count: null, outputs: [],
    source: "import pandas as pd\n\ndf = pd.read_csv(\"/datasets/sms-spam/train.csv\").drop_duplicates()\ndf.shape" },
  { id: "balance", cell_type: "code", metadata: { tags: ["balance"] }, execution_count: null, outputs: [],
    source: "df[\"label\"].value_counts().plot(kind=\"bar\", title=\"Class balance\")" },
];

/** Replaces the cells of a notebook in the home folder after its first cell (the brief). */
export function setNotebookCells(m: MockMachine, notebook: string, cells: unknown[]): void {
  const path = `${HOME}/${notebook}`;
  const n = m.fs.stat(path);
  if (n?.type !== "file") return;
  const nb = JSON.parse(n.content) as { cells: unknown[] };
  nb.cells = [nb.cells[0], ...cells.map((c) => JSON.parse(JSON.stringify(c)) as unknown)];
  m.fs.write(path, JSON.stringify(nb, null, 1) + "\n", m.system.actor(m.user));
}

/**
 * What an assessment lab starts with: only .bashrc (practice files never reach an assessment), and for AI Notebook
 * the assessment's notebook.
 */
export const assessmentHome = (kind?: LabKind): Record<string, { content: string; mode?: number }> => ({
  ".bashrc": { content: BASHRC },
  ...(kind === "ai_notebook" ? { [ASSESSMENT_NOTEBOOK]: { content: ASSESSMENT_IPYNB } } : {}),
});

export class MockMachine {
  readonly fs = new MockFs();
  readonly system: MockSystem;
  readonly docker?: MockDocker;
  readonly cluster?: MockCluster;
  /** Cloud lab: the AWS-compatible cloud inside the machine (plan §2.2). */
  readonly cloud?: MockCloud;
  readonly hostname: string;
  readonly user = STUDENT;
  readonly commands: Record<string, Command>;

  constructor(readonly kind: LabKind, home: { files?: Record<string, { content: string; mode?: number }>; from?: { machine: MockMachine } } = {}) {
    this.hostname = HOSTNAMES[kind];
    this.system = new MockSystem(this.fs);
    this.commands = kind === "docker_k8s" ? { ...LINUX_COMMANDS, ...EXTRA_COMMANDS, ...CONTAINER_COMMANDS }
      : kind === "ai_notebook" ? { ...LINUX_COMMANDS, ...EXTRA_COMMANDS, ...NOTEBOOK_COMMANDS }
      : kind === "cloud" ? { ...LINUX_COMMANDS, ...EXTRA_COMMANDS, ...CLOUD_COMMANDS }
      : { ...LINUX_COMMANDS, ...EXTRA_COMMANDS };
    if (kind === "cloud") this.cloud = new MockCloud();
    this.buildImage();
    if (kind === "docker_k8s") {
      this.docker = new MockDocker();
      this.docker.pull("nginx:1.27");          // images are pre-pulled on the lab host
      this.docker.pull("busybox:latest");
      this.cluster = new MockCluster();
      const docker = this.docker;
      this.cluster.localImage = (image) => docker.hasImage(image);
    }
    if (home.from) {
      this.fs.remove(HOME, ROOT, { recursive: true });
      home.from.machine.fs.copyTreeTo(this.fs, HOME, HOME);
    } else {
      this.seedHome(home.files ?? defaultHome(kind));
    }
  }

  private buildImage() {
    const fs = this.fs;
    for (const d of ["/bin", "/etc", "/home", "/opt", "/srv", "/usr", "/usr/bin", "/usr/local", "/usr/local/bin", "/var", "/var/log", "/var/spool", "/var/spool/cron", "/var/www", "/dev", "/proc"]) fs.mkdir(d);
    fs.mkdir("/root", ROOT, { mode: 0o700 });
    fs.mkdir("/tmp", ROOT, { mode: 0o1777 });
    fs.mkdir("/var/spool/cron/crontabs", ROOT, { mode: 0o1730 });
    fs.write("/etc/os-release", OS_RELEASE);
    fs.write("/etc/hostname", `${this.hostname}\n`);
    fs.write("/etc/hosts", `127.0.0.1 localhost\n127.0.1.1 ${this.hostname}\n`);
    fs.write("/etc/motd", "Welcome to your IREP lab.\n");
    fs.write("/etc/shells", "/bin/sh\n/bin/bash\n/usr/bin/bash\n");
    fs.write("/etc/sudoers", SUDOERS, ROOT, { mode: 0o440 });
    fs.mkdir("/etc/sudoers.d", ROOT, { mode: 0o750 });

    const sys = this.system;
    sys.addGroup("root", 0);
    sys.addGroup("adm", 4);
    sys.addGroup("sudo", 27);
    sys.addGroup("users", 100);
    sys.addGroup("crontab", 105);
    sys.addUser("root", { uid: 0 });
    sys.users.get("root")!.home = "/root";
    sys.addUser(STUDENT, { uid: 1000 });
    fs.mkdir(HOME, ROOT, { mode: 0o750 });
    fs.chown(HOME, STUDENT, STUDENT);
    sys.addToGroup(STUDENT, "sudo");
    sys.addToGroup(STUDENT, "adm");
    sys.addService("cron", { description: "Regular background program processing daemon", active: true, enabled: true });
    sys.addService("ssh", { description: "OpenBSD Secure Shell server", port: 22, active: true, enabled: true });
    if (this.kind === "docker_k8s") {
      sys.addGroup("docker", 999);
      sys.addToGroup(STUDENT, "docker");
      sys.addService("docker", { description: "Docker Application Container Engine", active: true, enabled: true });
      sys.addService("containerd", { description: "containerd container runtime", active: true, enabled: true });
      sys.addService("k3s", { description: "Lightweight Kubernetes", port: 6443, active: true, enabled: true });
      for (const p of ["docker-ce", "kubectl", "helm", "k3s"]) sys.packages.add(p);
    }
    if (this.kind === "ai_notebook") {
      for (const p of ["python3", "python3-pip", "jupyter-server"]) sys.packages.add(p);
      // Read-only, like the real mount: students read the data and save their own files in ~/.
      fs.mkdir("/datasets", ROOT, { mode: 0o555 });
      fs.mkdir("/datasets/sms-spam", ROOT, { mode: 0o555 });
      fs.write("/datasets/sms-spam/train.csv", SMS_TRAIN, ROOT, { mode: 0o444 });
      fs.write("/datasets/sms-spam/test.csv", SMS_TEST, ROOT, { mode: 0o444 });
    }
    if (this.kind === "cloud") {
      for (const p of ["awscli", "terraform", "python3"]) sys.packages.add(p);
      sys.addService("cloud-emulator", { description: "AWS-compatible cloud for this lab", port: 4566, active: true, enabled: true });
    }
  }

  private seedHome(files: Record<string, { content: string; mode?: number }>) {
    const owner = this.system.actor(STUDENT);
    for (const [rel, f] of Object.entries(files)) {
      const path = `${HOME}/${rel}`;
      const dir = path.slice(0, path.lastIndexOf("/"));
      if (!this.fs.exists(dir)) this.fs.mkdir(dir, owner, { parents: true });
      this.fs.write(path, f.content, owner, { mode: f.mode ?? 0o644 });
      this.fs.stat(path)!.mtime = mockNow() - 2 * DAY;
    }
  }

  homeOf(user: string): string {
    return this.system.users.get(user)?.home ?? `/home/${user}`;
  }

  /** Run one command line (tests, setup scripts, checks). Default user is the student. */
  run(line: string, o: { user?: string; cwd?: string } = {}): Result {
    const sh = newShell(this, o.user ?? STUDENT);
    if (o.cwd) sh.cwd = o.cwd;
    return execLine(this, sh, line);
  }

  /** Every listening TCP port and what serves it. NodePorts listen on the node, as with k3s. */
  listening(): Map<number, string> {
    const out = new Map<number, string>(this.system.servicePorts());
    if (this.docker) for (const [p, c] of this.docker.publishedPorts()) out.set(p, `docker:${c.name}`);
    if (this.cluster) {
      out.set(6443, "k3s");
      for (const [p, s] of this.cluster.nodePorts()) out.set(p, `nodeport:${s.name}`);
    }
    return out;
  }

  /** A GET from inside the machine (curl, http_ok checks). null = connection refused. */
  httpGet(url: string): { status: number; body: string; server: string } | null {
    const m = /^(?:https?:\/\/)?([^/:]+)(?::(\d+))?(\/.*)?$/.exec(url);
    if (!m) return null;
    const host = m[1];
    const port = Number(m[2] ?? 80);
    // the cloud's own hosts: website endpoints and function URLs (*.localhost:4566)
    if (this.cloud && port === 4566 && host.endsWith(".localhost")) return this.cloud.http(host, m[3] ?? "/");
    if (!["localhost", "127.0.0.1", this.hostname, NODE_NAME, "0.0.0.0"].includes(host)) return null;
    const who = this.listening().get(port);
    if (!who) return null;
    const nginxPage = (title: string) => `<!DOCTYPE html>\n<html>\n<head><title>${title}</title></head>\n<body>\n<h1>${title}</h1>\n</body>\n</html>\n`;
    if (who === "nginx" || who === "apache2") {
      return { status: 200, body: who === "nginx" ? nginxPage("Welcome to nginx!") : nginxPage("Apache2 Ubuntu Default Page"), server: who === "nginx" ? "nginx/1.24.0 (Ubuntu)" : "Apache/2.4.58 (Ubuntu)" };
    }
    const path = m[3] ?? "/";
    if (who.startsWith("docker:")) {
      const c = this.docker!.containers.get(who.slice(7))!;
      return this.serve(c.image, path, `Hello from ${c.name}`);
    }
    if (who.startsWith("nodeport:")) {
      const svc = this.cluster!.service(who.slice(9), [...this.cluster!.services.values()].find((s) => s.name === who.slice(9))?.namespace);
      const pods = svc ? this.cluster!.endpoints(svc) : [];
      if (!pods.length) return null;   // no ready pods: connection refused
      return this.serve(pods[0].image, path, "Hello from Kubernetes");
    }
    return { status: 404, body: "404 page not found\n", server: who };
  }

  /** What an image answers: a built app's routes (from its app.py), or the nginx welcome page. */
  private serve(image: string, path: string, fallbackTitle: string): { status: number; body: string; server: string } {
    const page = (title: string) => `<!DOCTYPE html>\n<html>\n<head><title>${title}</title></head>\n<body>\n<h1>${title}</h1>\n</body>\n</html>\n`;
    const img = this.docker?.images.get(imageKey(image));
    if (img?.routes) {
      const body = img.routes[path.split("?")[0]];
      return body === undefined
        ? { status: 404, body: "<!doctype html>\n<title>404 Not Found</title>\n<h1>Not Found</h1>\n", server: "Werkzeug/3.0.3 Python/3.12.7" }
        : { status: 200, body: `${body}\n`, server: "Werkzeug/3.0.3 Python/3.12.7" };
    }
    return { status: 200, body: page(image.startsWith("nginx") ? "Welcome to nginx!" : fallbackTitle), server: "nginx/1.27.3" };
  }

  podLogs(pod: string): string[] {
    return [
      "/docker-entrypoint.sh: /docker-entrypoint.d/ is not empty, will attempt to perform configuration",
      "/docker-entrypoint.sh: Configuration complete; ready for start up",
      `${new Date(mockNow()).toISOString()} [notice] 1#1: start worker processes (${pod})`,
    ];
  }

  /** Rough memory use for the resource meter and `free`. */
  memoryMb(): number {
    const containers = this.docker ? [...this.docker.containers.values()].filter((c) => c.status === "running").length : 0;
    const pods = this.cluster ? this.cluster.allPods().filter((p) => p.ready).length : 0;
    return BASE_MEMORY_MB[this.kind] + 45 * containers + 38 * pods;
  }

  /** The home folder as relative path -> node, for downloads, changes and the explorer. */
  homeFiles(): Array<{ path: string; content: string; mtime: number; type: "file" | "dir" }> {
    return this.fs.descendants(HOME).map((abs) => {
      const n = this.fs.stat(abs)!;
      return { path: abs.slice(HOME.length + 1), content: n.content, mtime: n.mtime, type: n.type };
    });
  }
}
