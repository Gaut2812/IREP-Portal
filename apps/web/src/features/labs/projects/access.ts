import { fetchApi } from "@/lib/api";
import { file } from "./model";

export type EnvironmentInfo = { key: string; name: string; labs: string[]; profiles: string[] };
export type Rule = { id: string; name: string; environments: string[]; custom: boolean };
export type CloudRequest = {
  id: string;
  student: string;
  provider: string;
  template: string;
  region: string;
  hours: number;
  budget_paise: number;
  reason: string;
  status: "pending" | "denied" | "active" | "cleaning" | "cleaned";
  note: string | null;
  requested_at: string;
  expires_at: string | null;
  cleanup: { removed?: string[]; error?: string } | null;
};
export type Cloud = {
  providers: { key: string; name: string; state: string; detail: string }[];
  templates: { key: string; name: string; budget_paise: number }[];
  regions: string[];
  max_hours: number;
  requests: CloudRequest[];
  reserved_paise?: number;
  limit_paise?: number;
};
export type Weight = { id: string; name: string; percent: number };
const base = "/virtual-labs";
const send = (method: string, body: unknown = {}) => ({ method, body: JSON.stringify(body) });
export const access = {
  environments: () =>
    fetchApi<{ environments: EnvironmentInfo[]; batches?: Rule[]; programs?: Rule[] }>(base + "/environments"),
  /** null returns to the default: every environment is open. */
  assign: (scope: "batches" | "programs", id: string, environments: string[] | null) =>
    fetchApi(base + "/environments/" + scope + "/" + encodeURIComponent(id), send("PUT", { environments })),
  weights: async () => (await fetchApi<{ colleges: Weight[] }>(base + "/readiness")).colleges,
  weigh: (college: string, percent: number) => fetchApi(base + "/readiness/" + encodeURIComponent(college), send("PUT", { percent })),
  starter: async (lab: string) =>
    (await fetchApi<{ files: { path: string; text: string }[] }>(base + "/starters/" + lab)).files.map((f) =>
      file(f.path, f.text),
    ),
};
export const cloud = {
  get: () => fetchApi<Cloud>(base + "/cloud", { cache: "no-store" }),
  request: (body: { provider: string; template: string; region: string; hours: number; reason: string }) =>
    fetchApi<CloudRequest>(base + "/cloud", send("POST", body)),
  decide: (id: string, approve: boolean, note: string) =>
    fetchApi(base + "/cloud/" + id + "/decision", send("POST", { approve, note })),
  end: (id: string) => fetchApi(base + "/cloud/" + id + "/end", send("POST")),
  connect: (id: string, project: string, session: string) =>
    fetchApi<{ seconds: number; tag: string }>(base + "/cloud/" + id + "/connect", send("POST", { project, session })),
};
export const rupees = (paise: number) => "₹" + (paise / 100).toLocaleString("en-IN");
