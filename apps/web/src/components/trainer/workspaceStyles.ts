/**
 * Fernly versions of components/workspaceStyles for trainer pages (approvals, code reviews).
 * Same names, so a page swaps the import and keeps its markup; colours come from the
 * .irep-trainer tokens (trainer-theme.css), so the accent and dark mode follow the trainer's choice.
 */
import { BTN, BTN_SOFT, FIELD } from "./fernly";

export const panel = "rounded-[20px] bg-surface shadow-card";
export const workspace = "space-y-4 text-label text-ink [overflow-wrap:anywhere]";
export const field = FIELD.replace("rounded-full", "rounded-[12px]").replace("h-10 ", "min-h-10 py-2 ");
export const button = "tr-focus inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-label font-semibold transition-colors disabled:opacity-50";
export const primary = BTN;
export const secondary = BTN_SOFT;
export const tabStyle = (on: boolean) =>
  "flex items-center gap-1.5 font-semibold border-b-2 py-3 " +
  (on ? "border-[var(--tr-700)] text-[var(--tr-text)]" : "text-muted border-transparent hover:text-ink");
