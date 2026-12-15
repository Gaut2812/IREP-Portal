/**
 * Mock presets (plan v1.5 §5.5 plus the presets added on 2026-12-12). Pick one in the dev panel or with
 * `?mock=<id>` in the URL. The choice is kept in sessionStorage so a reload keeps it.
 *
 * `covers` lists the contract error codes and fail reasons a preset produces. `presets.test.ts` fails when an
 * error code or fail reason in the contract has no preset, and runs each one to prove the handlers really
 * return it (risk 4: mocks must show every failure, not only the happy path).
 */
import type { ErrorCode, FailReason } from "../api/schemas";

export interface PresetInfo {
  id: string;
  label: string;
  group: "launch" | "session" | "files" | "assessment" | "trainer" | "notebook" | "browser";
  covers?: Array<ErrorCode | FailReason>;
}

export const PRESETS = [
  { id: "happy", label: "Everything works", group: "launch", covers: ["SESSION_NOT_FOUND", "NOT_FOUND", "TRACK_LOCKED"] },
  { id: "queue", label: "Queued for a lab", group: "launch" },
  { id: "queue-timeout", label: "Queue times out", group: "launch", covers: ["queue_timeout"] },
  { id: "spawn-fail", label: "Lab fails to start", group: "launch", covers: ["spawn_error"] },
  { id: "quota-exhausted", label: "Lab quota used up", group: "launch", covers: ["QUOTA_EXHAUSTED", "quota"] },
  { id: "weekly-limit-reached", label: "Weekly practice time used up", group: "launch", covers: ["QUOTA_EXHAUSTED"] },
  { id: "weekly-limit-reached-assessment-open", label: "Weekly time used up, assessment still opens", group: "launch" },
  { id: "not-entitled", label: "Not entitled to Docker & K8s", group: "launch", covers: ["NOT_ENTITLED", "not_entitled"] },
  { id: "labs-unavailable", label: "Labs under maintenance", group: "launch", covers: ["LABS_UNAVAILABLE", "labs_unavailable"] },
  { id: "rate-limited", label: "Too many requests", group: "launch", covers: ["RATE_LIMITED"] },
  { id: "practice-already-running", label: "A practice lab is already running", group: "launch", covers: ["PRACTICE_RUNNING"] },
  { id: "practice-outside-lab-hours", label: "Outside the college's lab hours", group: "launch" },
  { id: "slow-network", label: "Slow network (400 ms)", group: "session" },
  { id: "terminal-drop", label: "Terminal connection drops", group: "session" },
  { id: "expiring", label: "Lab stops in 4 minutes", group: "session" },
  { id: "idle-warning", label: "Idle stop warning", group: "session" },
  { id: "host-lost", label: "Lab server lost", group: "session", covers: ["host_lost"] },
  { id: "admin-kill", label: "Stopped by an admin", group: "session", covers: ["admin_kill"] },
  { id: "trainer-message", label: "Message from the trainer", group: "session" },
  { id: "trainer-stop", label: "Trainer stops the lab", group: "session" },
  { id: "upload-too-large", label: "Upload too large", group: "files", covers: ["FILE_TOO_LARGE"] },
  { id: "home-quota-full", label: "Home folder full", group: "files", covers: ["HOME_QUOTA_FULL"] },
  { id: "upload-name-clash", label: "Upload name clash", group: "files", covers: ["CONFLICT"] },
  { id: "transfer-off-in-assessment", label: "File transfer off in an assessment", group: "files", covers: ["TRANSFER_DISABLED_IN_ASSESSMENT"] },
  { id: "assessment-not-open", label: "Assessment not open yet", group: "assessment", covers: ["ASSESSMENT_NOT_OPEN"] },
  { id: "assessment-closed", label: "Assessment closed", group: "assessment", covers: ["ASSESSMENT_CLOSED"] },
  { id: "assessment-in-progress", label: "Mid-assessment: 2 of 4 passed, 38 min left (reference p8, p10)", group: "assessment" },
  { id: "assessment-late-start", label: "Late start: 18 minutes left", group: "assessment" },
  { id: "assessment-5-min-left", label: "5 minutes left", group: "assessment" },
  { id: "assessment-time-up", label: "Time is up (auto-submit)", group: "assessment" },
  { id: "self-checks-exhausted", label: "No self-checks left", group: "assessment", covers: ["SELF_CHECKS_EXHAUSTED"] },
  { id: "already-submitted", label: "Already submitted", group: "assessment", covers: ["ALREADY_SUBMITTED"] },
  { id: "practice-while-assessment-open", label: "Start assessment while practising", group: "assessment", covers: ["PRACTICE_RUNNING"] },
  { id: "host-lost-in-assessment", label: "Lab lost during an assessment", group: "assessment", covers: ["ATTEMPT_INTERRUPTED"] },
  { id: "outage-short-in-assessment", label: "Short outage (+2 min)", group: "assessment" },
  { id: "trainer-extend-assessment", label: "Trainer adds 15 minutes", group: "assessment" },
  { id: "trainer-viewing", label: "Trainer is viewing", group: "trainer" },
  { id: "trainer-view-request", label: "Trainer must ask to view", group: "trainer", covers: ["VIEW_REQUEST_NEEDED"] },
  { id: "spectate-readonly-failed", label: "Read-only view unavailable", group: "trainer", covers: ["SPECTATE_READONLY_UNAVAILABLE"] },
  { id: "notebook-assessment", label: "AI Notebook: the \"Build a spam filter\" assessment is open", group: "notebook" },
  { id: "notebook-assessment-38min", label: "AI Notebook assessment: 2 of 4 passed, 38 min left", group: "notebook" },
  { id: "notebook-oom", label: "AI Notebook: 1.5 GB lab; the last cell runs out of memory", group: "notebook" },
  { id: "notebook-kernel-slow", label: "AI Notebook: a training cell runs over a minute", group: "notebook" },
  { id: "notebook-connection-drop", label: "AI Notebook: kernel connection drops while a cell runs", group: "notebook" },
  { id: "notebook-file-changed", label: "AI Notebook: the notebook changed in JupyterLab", group: "notebook" },
  { id: "browser-no-folder-link", label: "Browser without folder linking", group: "browser" },
] as const satisfies readonly PresetInfo[];

export type PresetId = (typeof PRESETS)[number]["id"];

const STORAGE_KEY = "irep_labs_mock_preset";
let current: PresetId = "happy";

export const isPresetId = (v: string): v is PresetId => PRESETS.some((p) => p.id === v);

export function getPreset(): PresetId {
  return current;
}

export function setPreset(id: PresetId): void {
  current = id;
  try { sessionStorage.setItem(STORAGE_KEY, id); } catch { /* not in a browser, or storage blocked */ }
}

/** Browser start-up: `?mock=` wins, then the last choice in this tab. */
export function loadPresetFromBrowser(): PresetId {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("mock");
    if (fromUrl && isPresetId(fromUrl)) setPreset(fromUrl);
    else {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved && isPresetId(saved)) current = saved;
    }
  } catch { /* storage blocked */ }
  return current;
}
