import { machineImages, type Project } from "../model";

/** Which screen a project opens in. The environment behind it is chosen separately, in workspaces.ts. */
export type Kind = "code" | "linux" | "cloud" | "data" | "ai" | "web" | "database" | "devops" | "network";
const machines: Record<string, Kind> = { linux: "linux", net: "network", ops: "devops", cloud: "cloud" };

export function kindOf(p: Pick<Project, "lab" | "mode">): Kind {
  if (machineImages[p.lab.id]) return p.mode === "Code Editor" ? "code" : machines[p.lab.id];
  if (p.mode === "Database Workspace") return "database";
  if (p.mode === "Notebook") return ["ai", "ml", "deep", "gen"].includes(p.lab.id) ? "ai" : "data";
  if (p.mode === "Full Stack IDE") return "web";
  return "code";
}
/** What runs in the environment: the VS Code server, JupyterLab, or only the services behind a portal screen. */
export const toolOf = (kind: Kind) => (kind === "code" ? "code" : kind === "data" || kind === "ai" ? "lab" : "ui");
export const kindNames: Record<Kind, string> = {
  code: "Programming Lab",
  linux: "Linux Administration Lab",
  cloud: "Cloud Computing Lab",
  data: "Data Science Lab",
  ai: "AI and Machine Learning Lab",
  web: "Web Development Lab",
  database: "Database and SQL Lab",
  devops: "DevOps Lab",
  network: "Networking Lab",
};
