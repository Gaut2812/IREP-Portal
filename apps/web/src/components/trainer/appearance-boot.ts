/**
 * Trainer appearance constants and the boot script, shared by the root layout (server) and
 * appearance.ts (client). No "use client" here, so the server gets the real string.
 */
export type TrainerTheme = "light" | "dark";

export const THEME_KEY = "irep_trainer_theme";
export const ACCENT_KEY = "irep_trainer_accent";
export const DEFAULT_ACCENT = "#1d7347";

/** The template's four accents. */
export const ACCENTS: { id: string; label: string }[] = [
  { id: "#1d7347", label: "Forest" },
  { id: "#1f4fa8", label: "Ocean" },
  { id: "#0f766e", label: "Teal" },
  { id: "#b1491d", label: "Ember" },
];

/**
 * Inline script for the root layout <head>: applies the saved choice before first paint.
 * The accent is checked against the four allowed values before it reaches a style.
 */
export const APPEARANCE_BOOT_SCRIPT = `(function(){try{var r=document.documentElement,t=localStorage.getItem(${JSON.stringify(THEME_KEY)}),a=localStorage.getItem(${JSON.stringify(ACCENT_KEY)});if(t==="dark")r.setAttribute("data-tr-dark","");if(${JSON.stringify(ACCENTS.map((x) => x.id).filter((x) => x !== DEFAULT_ACCENT))}.indexOf(a)>=0)r.style.setProperty("--tr-accent",a);}catch(e){}})();`;
