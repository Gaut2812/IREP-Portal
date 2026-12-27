/**
 * Vitest stand-in for next/font/google, which only exists inside a Next build. Every font loader
 * returns the shape Next gives (className, variable, style), so components that load a font
 * (TrainerShell's Plus Jakarta Sans) render in unit tests. Aliased in vitest.config.mts only.
 */
type FontResult = { className: string; variable: string; style: { fontFamily: string } };

const font = (name: string) => (): FontResult => ({
  className: `font-${name}`,
  variable: `--font-${name}`,
  style: { fontFamily: name },
});

export const Plus_Jakarta_Sans = font("jakarta");
export const Inter = font("inter");
export const JetBrains_Mono = font("jetbrains-mono");
export const Noto_Sans_Tamil = font("noto-sans-tamil");
