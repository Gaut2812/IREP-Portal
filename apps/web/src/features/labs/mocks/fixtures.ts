/**
 * Mock data (plan v1.5 §5.4). Dates are relative to the mock clock. Demo people match the portal's demo
 * accounts: student Priya R, trainer Arun Kumar.
 *
 * The trainer-side assessment definitions here include check params. They live only in the mock layer,
 * which a production build does not contain; student responses are built by `toStudentView`, which copies
 * only the fields the contract allows.
 */
import type { components } from "../api/types.gen";
import { DAY, HOUR, MIN, mockIso, mockNow } from "./clock";
import { getPreset } from "./presets";

/**
 * The AI Notebook lab's memory. The notebook-oom preset gives it 1.5 GB, so a real Pyodide kernel can reach the
 * amber and red RAM bar and the out-of-memory card with arrays of a few hundred MB.
 */
export const notebookMemMb = (): number => (getPreset() === "notebook-oom" ? 1536 : 4096);

type Schemas = components["schemas"];

export const ME = { studentId: "stu-priya", name: "Priya R", user: "priya" } as const;
export const TRAINER = { name: "Arun Kumar" } as const;
export const BATCHES: Schemas["Batch"][] = [
  { batchId: "batch-aids-5", name: "AI & DS · Sem 5 Batch" },
  { batchId: "batch-cse-3", name: "CSE · Sem 3 Batch" },
];
export const BATCH = BATCHES[0];

/** The people the UI reference shows, first; the rest fill the batch to 30. */
export const CLASSMATES = [
  { studentId: "stu-karthik", name: "Karthik V" },
  { studentId: "stu-divya", name: "Divya M" },
  { studentId: "stu-rahul", name: "Rahul P" },
  { studentId: "stu-vignesh", name: "Vignesh A" },
  { studentId: "stu-yamini", name: "Yamini L" },
  { studentId: "stu-sneha", name: "Sneha T" },
  ...["Arjun S", "Kavya R", "Harish K", "Nithya B", "Surya M", "Deepa L", "Gokul N", "Janani P", "Manoj R", "Swetha K", "Pranav T",
    "Lakshmi V", "Ashwin J", "Bhavana S", "Dinesh K", "Revathi M", "Sanjay P", "Keerthana R", "Vishal G", "Anitha D", "Karan B", "Pooja N", "Hari S"]
    .map((name) => ({ studentId: `stu-${name.split(" ")[0].toLowerCase()}`, name })),
];
export const BATCH_SIZE = CLASSMATES.length + 1;   // 30

export const WEEKLY_PRACTICE_LIMIT_MIN = 240;

/** A time today in India (the mock's clock), as epoch ms. */
export function istToday(hour: number, minute = 0, dayOffset = 0): number {
  const ist = new Date(mockNow() + IST_OFFSET_MS);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + dayOffset, hour, minute) - IST_OFFSET_MS;
}
const IST_OFFSET_MS = 330 * 60_000;

export function practiceEnvs(): Schemas["PracticeEnv"][] {
  return [
    {
      kind: "linux",
      title: "Linux Sandbox",
      summary: "A full Ubuntu 24.04 server with sudo and systemd. Commands, scripting, services, users, networking.",
      tracks: ["Software Engineering", "Cloud & DevOps"],
      spec: { os: "Ubuntu 24.04, sudo", vcpu: 1, memMb: 512, diskLimitMb: 2048, sessionMaxMin: 120, idleStopAfterMin: 20 },
      minSemester: 2,
      locked: false,
      homeUsedMb: 410,
      homeLimitMb: 2048,
      lastUsedAt: mockIso(-6 * DAY),
    },
    {
      kind: "docker_k8s",
      title: "Docker & Kubernetes Lab",
      summary: "Your own Docker engine and a real k3s cluster, with kubectl and helm. Build, run, deploy, break and fix.",
      tracks: ["Cloud & DevOps"],
      spec: { os: "Ubuntu 24.04, Docker 28, k3s v1.37", vcpu: 2, memMb: 3072, diskLimitMb: 10240, sessionMaxMin: 120, idleStopAfterMin: 20 },
      minSemester: 5,
      locked: false,
      homeUsedMb: 96,
      homeLimitMb: 2048,
      lastUsedAt: mockIso(-2 * HOUR),
    },
    {
      kind: "ai_notebook",
      title: "AI Notebook",
      summary: "Python notebooks with pandas, scikit-learn and matplotlib. Datasets are ready in /datasets.",
      tracks: ["AI & Data Science"],
      spec: {
        os: "Ubuntu 24.04, JupyterLab 4", vcpu: 2, memMb: notebookMemMb(), diskLimitMb: 5120, sessionMaxMin: 120, idleStopAfterMin: 20,
        kernel: "Python 3.12 · scikit-learn 1.6", datasets: [{ name: "sms-spam", sizeMb: 0.5 }],
      },
      minSemester: 2,
      locked: false,
      homeUsedMb: 38,
      homeLimitMb: 2048,
      lastUsedAt: mockIso(-3 * DAY),
    },
    {
      kind: "cloud",
      title: "Cloud Lab",
      summary: "An AWS-style cloud inside your lab: S3, IAM, Lambda and DynamoDB, with the aws CLI and Terraform. Nothing to pay.",
      tracks: ["Cloud & DevOps"],
      spec: {
        os: "Ubuntu 24.04, aws-cli 2, Terraform 1.10", vcpu: 1, memMb: 1024, diskLimitMb: 2048, sessionMaxMin: 120, idleStopAfterMin: 20,
        cloud: { provider: "emulator", region: "ap-south-1", services: ["S3", "IAM", "Lambda", "DynamoDB"] },
      },
      minSemester: 5,
      locked: false,
      homeUsedMb: 12,
      homeLimitMb: 2048,
    },
  ];
}

/** The lab kinds each check runs on (plan AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §4.1). Unlisted checks run on Linux and Docker & K8s. */
const ANY_KIND: Schemas["LabKind"][] = ["linux", "docker_k8s", "ai_notebook", "cloud"];
const CHECK_KINDS: Partial<Record<Schemas["CheckType"], Schemas["LabKind"][]>> = {
  script: ANY_KIND, file_exists: ANY_KIND, file_contains: ANY_KIND, http_ok: ANY_KIND,
  nb_variable: ["ai_notebook"], nb_output_type: ["ai_notebook"], nb_metric: ["ai_notebook"], nb_runs_clean: ["ai_notebook"],
  aws_s3_bucket_exists: ["cloud"], aws_s3_public_access_blocked: ["cloud"], aws_s3_bucket_setting: ["cloud"], aws_s3_lifecycle_rule: ["cloud"],
  aws_iam_user_policy: ["cloud"], aws_lambda_invoke: ["cloud"], aws_dynamodb_table: ["cloud"], aws_resource_count: ["cloud"],
};
export const checkRunsOn = (type: Schemas["CheckType"], kind: Schemas["LabKind"]) => (CHECK_KINDS[type] ?? ["linux", "docker_k8s"]).includes(kind);

/** Every check template, or with `kind` only those that lab can run. */
export function checkTemplates(kind?: Schemas["LabKind"]): Schemas["CheckTemplate"][] {
  return allCheckTemplates().filter((t) => !kind || checkRunsOn(t.type, kind));
}

function allCheckTemplates(): Schemas["CheckTemplate"][] {
  const p = (name: string, label: string, example: string) => ({ name, label, example });
  return [
    { type: "script", label: "Custom script (pass = exit 0)", params: [] },
    { type: "user_exists", label: "User exists", params: [p("user", "User name", "ravi"), p("home", "Home folder (optional)", "/home/ravi")] },
    { type: "user_in_group", label: "User in group", params: [p("user", "User name", "ravi"), p("group", "Group", "devs")] },
    { type: "file_exists", label: "File exists", params: [p("path", "Path", "/opt/app/config.yml"), p("maxMb", "At most MB (optional)", "50")] },
    { type: "file_contains", label: "File contains text", params: [p("path", "Path", "/etc/motd"), p("text", "Text", "Welcome")] },
    { type: "file_permissions", label: "File permissions", params: [p("path", "Path", "/srv/project"), p("group", "Group (optional)", "devs"), p("mode", "Mode", "2770")] },
    { type: "service_running", label: "Service is running", params: [p("service", "Service", "nginx")] },
    { type: "service_enabled", label: "Service starts at boot", params: [p("service", "Service", "nginx")] },
    { type: "port_listening", label: "Port is listening", params: [p("port", "Port", "8080")] },
    { type: "http_ok", label: "URL answers 200", params: [p("url", "URL", "http://localhost:8080/health")] },
    { type: "docker_image_exists", label: "Docker image exists", params: [p("image", "Image", "myapp:1.0")] },
    { type: "docker_container_running", label: "Docker container running", params: [p("name", "Container name", "web")] },
    { type: "k8s_deployment_replicas", label: "Deployment has replicas", params: [p("name", "Deployment", "web"), p("replicas", "Replicas", "3")] },
    { type: "k8s_deployment_image", label: "Deployment uses image", params: [p("name", "Deployment", "web"), p("image", "Image", "nginx:1.27")] },
    { type: "k8s_service_port", label: "Service exposes port", params: [p("name", "Service", "web"), p("type", "Type", "NodePort"), p("nodePort", "Node port", "30080")] },
    { type: "k8s_probe_present", label: "Container has a probe", params: [p("name", "Deployment", "web"), p("probe", "Probe", "readiness")] },
    { type: "nb_variable", label: "Notebook variable", params: [p("notebook", "Notebook", "spam.ipynb"), p("expr", "Python expression that must be True ({rows}: rows of the dataset file below)", "len(df) == {rows} and df.duplicated().sum() == 0"), p("rowsOf", "Dataset file for {rows} (optional)", "sms-spam/train.csv")] },
    { type: "nb_output_type", label: "Notebook shows an output", params: [p("notebook", "Notebook", "spam.ipynb"), p("mime", "Output type", "image/png"), p("tag", "Cell tag (optional)", "balance")] },
    { type: "nb_metric", label: "Score on a hidden test set", params: [p("notebook", "Notebook that writes it (optional)", "spam.ipynb"), p("predictions", "Predictions file", "predictions.csv"), p("dataset", "Dataset", "sms-spam"), p("metric", "Metric", "f1"), p("pass", "Full points at", "0.90"), p("zero", "No points below", "0.80")] },
    { type: "nb_runs_clean", label: "Notebook runs from top to bottom", params: [p("notebook", "Notebook", "spam.ipynb")] },
    { type: "aws_s3_bucket_exists", label: "S3 bucket exists", params: [p("bucket", "Bucket", "techzon-2027-site")] },
    { type: "aws_s3_public_access_blocked", label: "S3 public access blocked", params: [p("bucket", "Bucket", "irep-college-records")] },
    { type: "aws_s3_bucket_setting", label: "S3 bucket setting", params: [p("bucket", "Bucket", "irep-college-records"), p("versioning", "Versioning (optional)", "Enabled"), p("encryption", "Encryption (optional)", "AES256")] },
    { type: "aws_s3_lifecycle_rule", label: "S3 lifecycle rule", params: [p("bucket", "Bucket", "irep-college-records"), p("storageClass", "Moves to", "GLACIER"), p("days", "After days", "30")] },
    { type: "aws_iam_user_policy", label: "IAM user can only do this", params: [p("user", "User", "intern"), p("allow", "Allowed action and resource", "s3:GetObject arn:aws:s3:::irep-college-records/*"), p("deny", "Must not have (optional)", "AdministratorAccess")] },
    { type: "aws_lambda_invoke", label: "Lambda answers", params: [p("function", "Function", "register"), p("contains", "Reply contains", "registered")] },
    { type: "aws_dynamodb_table", label: "DynamoDB table exists", params: [p("table", "Table", "registrations"), p("key", "Partition key (optional)", "email")] },
    { type: "aws_resource_count", label: "Number of resources", params: [p("type", "Resource type", "nat_gateway"), p("max", "At most", "0")] },
  ];
}

export interface MockAssessment {
  def: Schemas["AssessmentDef"] & { assessmentId: string };
  setBy: string;
  /** Student-side state for Priya before any action in this mock run. */
  myState: Schemas["StudentAssessmentState"];
  graded?: { score: number; passed: boolean[]; feedback: string; submittedAt: string };
}

const task = (ordinal: number, textMd: string, points: number, type: Schemas["CheckType"], params: Record<string, string>, failMessage: string): Schemas["AssessmentTaskDef"] => ({
  taskId: `t${ordinal}`, ordinal, textMd, points, check: { type, params, timeoutSec: 20 }, failMessage,
});

const SPAM_NB = "spam.ipynb";

export function assessments(): MockAssessment[] {
  // Today 10 AM – 5 PM when the clock allows it (as in the reference); otherwise a window around now.
  const now = mockNow();
  const todayOpen = istToday(10), todayClose = istToday(17);
  const [opens, closes] = now >= todayOpen && now < todayClose - 30 * MIN ? [todayOpen, todayClose] : [now - 4 * HOUR, now + 3 * HOUR];
  const iso = (ms: number) => new Date(ms).toISOString();
  // The AI Notebook assessment shows with the notebook presets only: the default list is the UI reference's.
  const notebook = getPreset().startsWith("notebook-");
  const all: MockAssessment[] = [
    {
      setBy: TRAINER.name,
      myState: "open",
      def: {
        assessmentId: "asm-deploy-web",
        title: "Deploy and expose a web app",
        kind: "docker_k8s",
        batchIds: [BATCH.batchId],
        briefMd: "Your team's web app must run on Kubernetes. Use the cluster in this lab. Any method is fine: kubectl commands or YAML files.",
        opensAt: iso(opens),
        closesAt: iso(closes),
        timeLimitMin: 60,
        selfChecksAllowed: 3,
        status: "open",
        lastTestRunOk: true,
        tasks: [
          task(1, "Create a Deployment named `web` using `nginx:1.27`", 10, "k8s_deployment_image", { name: "web", image: "nginx:1.27" }, "No Deployment named web using nginx:1.27 found."),
          task(2, "Run 3 replicas, all available", 10, "k8s_deployment_replicas", { name: "web", replicas: "3" }, "web does not have 3 available replicas."),
          task(3, "Expose it with a NodePort Service on port 30080", 15, "k8s_service_port", { name: "web", type: "NodePort", nodePort: "30080" }, "no Service named web found"),
          task(4, "Add a readiness probe on path `/`", 15, "k8s_probe_present", { name: "web", probe: "readiness" }, "No readinessProbe found on container nginx."),
        ],
      },
    },
    {
      // AI Notebook (plan §2.1, nbgrader style): checks run the saved notebook from the top in a fresh kernel.
      setBy: TRAINER.name,
      myState: "open",
      def: {
        assessmentId: "asm-spam-filter",
        title: "Build a spam filter",
        kind: "ai_notebook",
        batchIds: [BATCH.batchId],
        briefMd: "Students keep getting fake KYC and prize messages. Build a spam filter in `spam.ipynb` from the messages in `/datasets/sms-spam`.",
        opensAt: iso(opens),
        closesAt: iso(closes),
        timeLimitMin: 60,
        selfChecksAllowed: 3,
        status: "open",
        lastTestRunOk: true,
        tasks: [
          task(1, "Load `train.csv` into `df` and drop duplicate rows", 10, "nb_variable",
            { notebook: SPAM_NB, expr: "len(df) == {rows} and df.duplicated().sum() == 0", rowsOf: "sms-spam/train.csv" }, "`df` still has duplicate rows, or not all the rows of train.csv."),
          task(2, "Plot the class balance", 10, "nb_output_type", { notebook: SPAM_NB, mime: "image/png", tag: "balance" }, "No chart found when the notebook runs. Show the plot in a cell."),
          task(3, "Train a model and save it as `model.joblib`", 10, "file_exists", { path: "/home/priya/model.joblib", maxMb: "50" }, "model.joblib was not found in your home folder (or it is over 50 MB)."),
          task(4, "Write `predictions.csv` (`id,label`) for `test.csv`, with an F1 of 0.90 or more on spam", 20, "nb_metric",
            { notebook: SPAM_NB, predictions: "predictions.csv", dataset: "sms-spam", metric: "f1", pass: "0.90", zero: "0.80" }, "predictions.csv was not found."),
        ],
      },
    },
    {
      setBy: TRAINER.name,
      myState: "upcoming",
      def: {
        assessmentId: "asm-users-groups",
        title: "Users, groups and permissions",
        kind: "linux",
        batchIds: [BATCH.batchId],
        briefMd: "A new developer joins the team. Set up their account and a shared project folder on this server.",
        setupScript: "mkdir -p /srv/project && groupadd devs",
        opensAt: iso(istToday(10, 0, 1)),
        closesAt: iso(istToday(13, 0, 1)),
        timeLimitMin: 45,
        selfChecksAllowed: 3,
        status: "scheduled",
        lastTestRunOk: true,
        tasks: [
          task(1, "Create user `ravi` with home folder", 10, "user_exists", { user: "ravi", home: "/home/ravi" }, "User ravi with home /home/ravi not found."),
          task(2, "Add `ravi` to group `devs`", 10, "user_in_group", { user: "ravi", group: "devs" }, "ravi is not in devs."),
          task(3, "`/srv/project` owned by group devs, mode 2770", 10, "file_permissions", { path: "/srv/project", group: "devs", mode: "2770" }, "/srv/project is not devs with mode 2770."),
          { ...task(4, "Only devs can run `systemctl restart nginx` with sudo", 10, "script", {}, "ravi cannot restart nginx with sudo yet."),
            check: { type: "script", params: {}, script: 'sudo -l -U ravi | grep -q "systemctl restart nginx"', timeoutSec: 20 } },
          task(5, "`nginx` starts at boot", 10, "service_enabled", { service: "nginx" }, "nginx is not enabled."),
        ],
      },
    },
    {
      setBy: TRAINER.name,
      myState: "graded",
      graded: {
        score: 42, passed: [true, true, true, true, false],
        feedback: "Good loop and argument handling. Task 5 needed the cron entry under your own user: try `crontab -e` in the free lab.",
        submittedAt: iso(istToday(15, 12, -13)),
      },
      def: {
        assessmentId: "asm-shell-basics",
        title: "Shell scripting basics",
        kind: "linux",
        batchIds: [BATCH.batchId],
        briefMd: "Write small Bash scripts in `~/scripts`.",
        opensAt: iso(istToday(10, 0, -13)),
        closesAt: iso(istToday(17, 0, -13)),
        timeLimitMin: 45,
        selfChecksAllowed: 3,
        status: "closed",
        lastTestRunOk: true,
        tasks: [
          task(1, "Write `~/scripts/hello.sh` that prints `Hello, IREP`.", 10, "file_contains", { path: "/home/priya/scripts/hello.sh", text: "Hello, IREP" }, "hello.sh does not print the greeting."),
          task(2, "Make `hello.sh` executable.", 10, "file_permissions", { path: "/home/priya/scripts/hello.sh", mode: "755" }, "hello.sh is not executable."),
          task(3, "Write `count.sh` that prints the number of lines in a file given as `$1`.", 10, "script", {}, "count.sh gave the wrong count."),
          task(4, "Make `backup.sh` stop on the first error.", 10, "script", {}, "backup.sh does not stop on errors."),
          task(5, "Schedule `backup.sh` daily at 02:00 with cron.", 10, "script", {}, "No cron entry for backup.sh."),
        ],
      },
    },
  ];
  return notebook ? all : all.filter((a) => a.def.kind !== "ai_notebook");
}

/** A trainer draft; not in the reference, used by tests to show drafts never reach students. */
export function draftAssessment(): MockAssessment {
  return {
    setBy: TRAINER.name,
    myState: "upcoming",
    def: {
      assessmentId: "asm-docker-images",
      title: "Docker images and volumes",
      kind: "docker_k8s",
      batchIds: [BATCH.batchId],
      briefMd: "Build an image and keep data in a volume.",
      opensAt: mockIso(3 * DAY),
      closesAt: mockIso(3 * DAY + 3 * HOUR),
      timeLimitMin: 40,
      selfChecksAllowed: 2,
      status: "draft",
      tasks: [
        task(1, "Build an image `myapp:1.0` from `~/myapp`.", 20, "docker_image_exists", { image: "myapp:1.0" }, "Image myapp:1.0 not found."),
        task(2, "Run it as a container named `web`.", 20, "docker_container_running", { name: "web" }, "Container web is not running."),
      ],
    },
  };
}

export const totalPoints = (def: Schemas["AssessmentDef"]) => def.tasks.reduce((n, t) => n + t.points, 0);

/** Student view of an assessment: only the contract's fields, never checks or setup scripts. */
export function toStudentView(a: MockAssessment, extra: Partial<Schemas["AssessmentForStudent"]> = {}): Schemas["AssessmentForStudent"] {
  const { def } = a;
  return {
    assessmentId: def.assessmentId,
    title: def.title,
    kind: def.kind,
    setBy: a.setBy,
    briefMd: def.briefMd,
    opensAt: def.opensAt,
    closesAt: def.closesAt,
    timeLimitMin: def.timeLimitMin,
    totalPoints: totalPoints(def),
    selfChecksAllowed: def.selfChecksAllowed,
    selfChecksUsed: 0,
    tasks: def.tasks.map((t) => ({ taskId: t.taskId ?? `t${t.ordinal}`, ordinal: t.ordinal, textMd: t.textMd, points: t.points })),
    state: a.myState,
    batchName: BATCH.name,
    attemptsAllowed: 1,
    ...(a.graded ? {
      score: a.graded.score, submittedAt: a.graded.submittedAt, hasFeedback: true,
      tasksPassed: a.graded.passed.filter(Boolean).length,
    } : {}),
    serverNow: mockIso(),
    ...extra,
  };
}
