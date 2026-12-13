/**
 * Button styles of the lab screens (UI reference): green action, blue outline, grey disabled, red stop.
 * Built on the kit's `buttonClass` sizes and radius.
 */
import { cn } from "@/lib/cn";

const base = "inline-flex items-center justify-center gap-1.5 rounded-tile font-medium transition-colors h-9 px-4 text-body disabled:pointer-events-none";

export const labButton = {
  action: cn(base, "bg-action text-white hover:bg-action-hover disabled:opacity-50"),
  outline: cn(base, "border border-brand bg-surface text-brand hover:bg-brand-soft disabled:opacity-50"),
  secondary: cn(base, "border border-line bg-surface text-ink hover:bg-surface-2 disabled:opacity-50"),
  muted: cn(base, "bg-line-soft text-muted"),
  danger: cn(base, "bg-danger text-white hover:opacity-90 disabled:opacity-50"),
  /** Brand blue: "Message all", "Send" on the Lab board (p10). */
  primary: cn(base, "bg-brand text-white hover:bg-brand-hover disabled:opacity-50"),
  /** Row actions in tables: View, Result, Give retry (p10, p12). */
  row: "inline-flex items-center justify-center gap-1.5 rounded-tile border border-line bg-surface h-8 px-3 text-label font-medium text-ink hover:bg-surface-2 disabled:opacity-50 disabled:pointer-events-none",
};
