import { ApiError } from "@/lib/api";
import { emptyNotebook, newCell, serializeNotebook } from "../notebook/nbformat";

export const environments = [
  "Notebook",
  "Code Editor",
  "Full Stack IDE",
  "SQL Workspace",
  "Coding Workspace",
  "Terminal Workspace",
  "Database Workspace",
] as const;
export type Environment = (typeof environments)[number];
export type Lab = {
  id: string;
  name: string;
  detail: string;
  tech: string[];
  modes: Environment[];
  enabled: boolean;
  program: string;
  gpu: boolean;
};
export type Machine = { name: string; cpu: number; ram: number; gpu: string; memory: number; seats: number };
export type Policy = { gpu: number; cpu: number; idle: number; session: number; storage: number; period: string };
export type Config = {
  labs: Lab[];
  machines: Machine[];
  policy: Policy;
  limits: { scope: "Student" | "Batch"; id: string; minutes: number }[];
};
export type Allocation = {
  id: string;
  batch: string | null;
  program: string | null;
  track: string | null;
  trainers: string[];
};
export type Entry = { path: string; text: string; data?: Blob; folder?: boolean };
export type Status =
  | "Draft"
  | "In progress"
  | "Submitted"
  | "Under review"
  | "Changes requested"
  | "Resubmitted"
  | "Approved"
  | "Completed";
export type ProjectInfo = {
  volume?: boolean;
  id: string;
  name: string;
  description: string;
  program: string;
  batch: string;
  category: string;
  lab: Lab;
  mode: Environment;
  tech: string;
  runtime: string;
  updated: number;
  opened: number;
  bytes: number;
  archived?: boolean;
  sample?: boolean;
  assignment?: string;
  /** Coding projects: the version last agreed with the account, and whether this browser has newer changes. */
  version?: number;
  unsent?: boolean;
  status: Status;
  team?: string;
};
export type Project = ProjectInfo & { files: Entry[] };
export type Snapshot = {
  id: string;
  project: string;
  name: string;
  description: string;
  outcomes: string;
  when: number;
  files: Entry[];
  status: Status;
  feedback?: string;
  marks?: number;
  assignment?: string;
  results?: CheckResult[] | null;
  /** When the trainer evaluated it, the number of this submission, and the revision of the assignment it answers. */
  reviewed?: number | null;
  version?: number;
  revision?: number | null;
};
export type Check = { name: string; command: string; expected: string };
export type CheckResult = { name: string; ok: boolean; code: number; output: string };
export type Assignment = {
  mode?: Environment;
  id: string;
  title: string;
  batch: string;
  program: string;
  lab: string;
  tech: string;
  runtime: string;
  trainer: string;
  due: string;
  difficulty: string;
  instructions: string;
  criteria: string;
  sample?: boolean;
  /** Trainers get the full checks, students only their names. */
  checks?: (Check | string)[];
  status?: "open" | "closed" | "archived";
  revision?: number;
  limits?: TaskLimits | null;
  /** Only for trainers. null: the whole batch. */
  students?: string[] | null;
};
export type TaskLimits = { cpu?: number | null; ram?: number | null; minutes?: number | null; gpu: boolean };

function lab(id: string, name: string, detail: string, tech: string, modes: number[], gpu = false): Lab {
  return {
    id,
    name,
    detail,
    tech: tech.split(", "),
    modes: modes.map((i) => environments[i]),
    gpu,
    enabled: true,
    program: "",
  };
}
export const defaults: Config = {
  labs: [
    lab(
      "ai",
      "Artificial Intelligence",
      "Build vision models and inspect predictions.",
      "Python, TensorFlow, PyTorch",
      [0, 1],
      true,
    ),
    lab(
      "ml",
      "Machine Learning",
      "Prepare features and evaluate classifiers.",
      "Python, scikit-learn, PyTorch",
      [0, 1],
      true,
    ),
    lab(
      "deep",
      "Deep Learning",
      "Track neural network training and loss.",
      "PyTorch, TensorFlow, Python",
      [0, 1],
      true,
    ),
    lab(
      "gen",
      "Generative AI",
      "Test prompts and compare model settings.",
      "Python, PyTorch, JavaScript",
      [0, 1],
      true,
    ),
    lab("data", "Data Science", "Explore datasets with tables and charts.", "Python, pandas", [0, 1], true),
    lab("py", "Python Programming", "Write scripts and inspect console output.", "Python", [1, 0]),
    lab("java", "Java Programming", "Organize classes and review compilation.", "Java", [1]),
    lab("cpp", "C and C++ Programming", "Practice systems programming with custom input.", "C++, C", [1]),
    lab(
      "full",
      "Full Stack Development",
      "Connect client and server project files.",
      "React, Node.js, TypeScript, JavaScript",
      [2, 1],
    ),
    lab(
      "web",
      "Web Development",
      "Preview HTML and CSS at different widths.",
      "HTML, CSS, JavaScript, TypeScript",
      [2, 1],
    ),
    lab("sql", "SQL and Database", "Query your own PostgreSQL, MySQL-compatible and SQLite databases.", "SQL", [6, 3]),
    lab("analytics", "Data Analytics", "Build charts and inspect dashboard data.", "Python, pandas, SQL", [0, 3]),
    lab(
      "dsa",
      "DSA and Coding",
      "Solve algorithm problems with test cases.",
      "Python, Java, C, C++, JavaScript",
      [4],
    ),
    lab("ops", "DevOps", "Manage images, containers, pipelines and Kubernetes from one console.", "YAML, Bash", [5, 1]),
    lab("linux", "Linux Administration", "Work in a real Ubuntu terminal with users, services, packages and logs.", "Bash", [5]),
    lab("net", "Networking", "Draw a network, configure its devices and test real connectivity.", "Bash", [5]),
    lab("cloud", "Cloud Computing", "Manage servers, storage and networks in a cloud console, without costs.", "Bash", [5]),
  ],
  machines: [
    { name: "CPU Standard", cpu: 2, ram: 4, gpu: "", memory: 0, seats: 32 },
    { name: "CPU Advanced", cpu: 4, ram: 8, gpu: "", memory: 0, seats: 12 },
    { name: "GPU Standard", cpu: 4, ram: 16, gpu: "NVIDIA T4", memory: 16, seats: 2 },
    { name: "GPU Advanced", cpu: 8, ram: 32, gpu: "NVIDIA A10", memory: 24, seats: 1 },
  ],
  policy: { gpu: 120, cpu: 240, period: "Daily", idle: 15, session: 120, storage: 100 },
  limits: [],
};
/** Labs that run in a real virtual machine, and the image of each. */
export const machineImages: Record<string, string> = { ops: "devops", linux: "linux", net: "network", cloud: "cloud" };
export const VM = "Virtual Machine";
export function available(config: Config, program: string) {
  return config.labs.filter((l) => l.enabled && (!l.program || l.program === program));
}
export const samples = [
  ["Traffic Detection using YOLOv8", "ai"],
  ["Customer Churn Prediction", "ml"],
  ["Student Performance Analysis", "data"],
  ["E-commerce Web Application", "full"],
  ["Personal Portfolio Website", "web"],
  ["Banking Management System", "java"],
  ["Sales Analytics Dashboard", "analytics"],
  ["Employee SQL Database", "sql"],
  ["Image Classification using CNN", "deep"],
  ["Generative AI Chatbot", "gen"],
  ["House Price Prediction", "ml"],
  ["Sentiment Analysis", "gen"],
];
export const file = (path: string, text = ""): Entry => ({ path, text });
export const language: Record<string, string> = {
  py: "python",
  js: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  html: "html",
  css: "css",
  java: "java",
  cpp: "cpp",
  c: "c",
  json: "json",
  md: "markdown",
  sql: "sql",
  yaml: "yaml",
  yml: "yaml",
  sh: "shell",
  xml: "xml",
};
/** Without the character set, a browser shows ’ and ₹ as other characters. */
export const pageHead = '<!doctype html>\n<html lang="en">\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n';
export const ext = (path: string) => path.split(".").at(-1)?.toLowerCase() ?? "";
export function source(tech: string, blank = false) {
  const starters: Record<string, [string, string]> = {
    Java: [
      "src/Main.java",
      "public class Main {\n  public static void main(String[] args) {\n    double balance = 500.0;\n    System.out.println(balance);\n  }\n}",
    ],
    C: ["main.c", '#include <stdio.h>\nint main(void) {\n  puts("Hello, IREP");\n  return 0;\n}'],
    "C++": ["main.cpp", '#include <iostream>\nint main() {\n  std::cout << "Hello, IREP";\n}'],
    JavaScript: ["main.js", 'console.log("Hello, IREP");'],
    TypeScript: ["main.ts", 'const message: string = "Hello, IREP";\nconsole.log(message);'],
    Bash: ["setup.sh", "#!/bin/sh\npwd\nls"],
    YAML: ["deployment.yaml", "replicas: 2\nimage: demo:1.0"],
    HTML: ["index.html", pageHead + "<title>Welcome</title>\n<h1>Welcome</h1>"],
    CSS: ["style.css", "body { color: navy; }"],
    SQL: ["query.sql", "SELECT * FROM employees;"],
  };
  const [path, text] = starters[tech] ?? ["main.py", 'print("Hello, IREP")'];
  return file(path, blank ? "" : text);
}
export function starter(
  p: Pick<ProjectInfo, "name" | "mode" | "tech" | "lab">,
  blank = false,
  theme = p.name,
): Entry[] {
  if (p.mode === "Notebook") {
    const nb = emptyNotebook();
    const dataset = "label,value,score\nNorth,42,85\nEast,38,91\nSouth,58,73\nWest,67,89\n";
    const scripts: Record<string, string> = {
      ai: 'from sklearn.tree import DecisionTreeClassifier\nmodel = DecisionTreeClassifier().fit(df[["value"]], df.score > 80)\nprint(model.predict(df[["value"]]))',
      ml: 'from sklearn.linear_model import LinearRegression\nX = df[["value"]]\ny = df.score\nmodel = LinearRegression().fit(X, y)\nprint(model.score(X, y))',
      deep: "import torch\nnetwork = torch.nn.Sequential(torch.nn.Linear(2, 8), torch.nn.ReLU(), torch.nn.Linear(8, 2))\nprint(network)",
      gen: 'prompt = "Summarize the results in two sentences."\nprint(prompt)',
    };
    nb.cells = blank
      ? [newCell("code")]
      : [
          newCell("markdown", "# " + theme + "\nExplore the sample data, then adapt the model to your project."),
          newCell("code", 'import pandas as pd\ndf = pd.read_csv("sample.csv")\ndf.head()'),
          newCell("code", scripts[p.lab.id] ?? 'df.plot.bar(x="label", y="value")'),
        ];

    return [file("analysis.ipynb", serializeNotebook(nb)), ...(blank ? [] : [file("sample.csv", dataset)])];
  }
  if (p.mode === "Full Stack IDE") {
    const shop = p.lab.id === "full";
    return [
      file(
        "index.html",
        blank
          ? ""
          : pageHead + '<title>' + (shop ? "Everyday objects" : "Portfolio") + '</title>\n<link rel="stylesheet" href="/style.css"><script type="module" src="/app.' +
              (p.tech === "TypeScript" ? "ts" : "js") +
              '"></script><main>\n  <small>STUDIO / 01</small>\n  <h1>' +
              (shop ? "Everyday objects" : "Hello, I’m Anya.") +
              "</h1>\n  <p>" +
              (shop ? "A collection of considered essentials." : "I build accessible experiences for the web.") +
              "</p>\n  <button>" +
              (shop ? "View collection" : "View projects") +
              "</button>\n</main>",
      ),
      file(
        "style.css",
        blank
          ? ""
          : "body { background: #edf4ef; font: 16px system-ui; color: #18473b; }\nmain { padding: 12%; }\nh1 { font: bold 42px Georgia; }\nbutton { background: #18473b; color: white; border: 0; padding: 12px 20px; }",
      ),
      file(p.tech === "TypeScript" ? "app.ts" : "app.js", blank ? "" : 'console.log("Ready")'),
      file(
        "package.json",
        JSON.stringify({
          private: true,
          type: "module",
          scripts: { dev: "vite --configLoader runner --host 0.0.0.0 --port 3000" },
        }),
      ),
      file("vite.config.js", 'export default {cacheDir:"/tmp/vite-cache"}'),
      ...(shop
        ? [
            file(
              "server/index.js",
              blank
                ? ""
                : 'import {createServer} from "node:http";\ncreateServer((req,res)=>res.end("Hello IREP")).listen(3000);',
            ),
          ]
        : []),
    ];
  }
  return [source(p.mode === "SQL Workspace" ? "SQL" : p.tech, blank)];
}
export const id = () => crypto.randomUUID();
export const size = (f: Entry) => f.data?.size ?? new Blob([f.text]).size;
export const bytes = (files: Entry[]) => files.reduce((n, f) => n + size(f), 0);
export const pretty = (n: number) =>
  n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B";
export const date = (t: number | string) =>
  new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
/** What went wrong, in words for a student. Codes and class names stay out of it. */
export const message = (e: unknown) =>
  e instanceof ApiError ? e.detail || "The portal could not do this. Try again."
    : e instanceof TypeError && /fetch|network|load failed/i.test(e.message) ? "The portal cannot be reached. Check your network connection."
      : e instanceof DOMException && e.name === "TimeoutError" ? "The portal did not answer in time. Try again."
        : e instanceof Error ? e.message : "Unable to save. Check browser storage and retry.";
