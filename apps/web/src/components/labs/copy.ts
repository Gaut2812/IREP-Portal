/**
 * English text for the Linux and Docker & Kubernetes lab screens (labs plan v1.6, decision D1).
 *
 * Lab screens are English only, by the client's decision. This text lives here, not in
 * locales/en.json, so the en/ta parity test does not apply (CLAUDE.md rule 9, labs exception).
 * Wrap lab content in `lang="en"` so screen readers use English when the portal is in Tamil.
 * Placeholders use {name}; fill them with `fill()`.
 */

export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

export const labsCopy = {
  common: {
    loading: "Loading…",
    retry: "Try again",
    back_to_labs: "Back to Virtual Labs",
    offline: "You are offline. We will reconnect when your connection is back.",
    demo_lab: "Demo lab",
    cancel: "Cancel",
    close: "Close",
    confirm: "Confirm",
    something_wrong: "Something went wrong in the lab. The rest of the portal still works.",
  },
  kinds: {
    linux: "Linux Sandbox",
    docker_k8s: "Docker & Kubernetes",
  },
  pills: {
    running: "Running",
    practice: "Practice · no set exercises",
    assessment: "Assessment",
    open_now: "Open now",
    upcoming: "Upcoming",
    graded: "Graded · {score} / {total}",
    interrupted: "Interrupted",
    missed: "Missed",
    submitted: "Submitted",
    view_only: "View only",
  },
  /** Messages for the API's error codes (labs plan §4). */
  errors: {
    not_entitled: "This lab is not open for your semester or track yet.",
    quota_exhausted: "You have used this month's lab time. Ask your trainer for more time.",
    labs_unavailable: "Labs are not available right now. Try again in a few minutes.",
    lab_running: "You already have a lab running.",
    rate_limited: "Too many requests. Wait a moment and try again.",
    assessment_not_open: "This assessment is not open yet.",
    assessment_closed: "This assessment has closed.",
    already_submitted: "You have already submitted this assessment.",
    self_checks_exhausted: "You have used all your checks. You can still submit.",
    file_too_large: "That file is larger than 10 MB.",
    home_quota_full: "Your home folder is full. Delete some files and try again.",
    transfer_off_in_assessment: "File transfer is off during assessments.",
    view_request_needed: "Outside class time, ask the student before viewing.",
    conflict: "That did not work because something changed. Refresh and try again.",
    host_lost: "Your lab stopped because of a server problem.",
  } as Record<string, string>,
} as const;

/** The message for an API error code, or a general one. */
export function labError(code?: string | null): string {
  return (code && labsCopy.errors[code]) || labsCopy.common.something_wrong;
}
