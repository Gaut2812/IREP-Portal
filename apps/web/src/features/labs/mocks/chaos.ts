/**
 * Bad-network mode for the mocks (risk 4): every labs request waits 30–400 ms and 5% of them fail as a dropped
 * connection. Seeded, so a failing run can be replayed. The terminal mock (step 3) uses the same switch.
 *
 * Turn it on with `?chaos=1` (optionally `&chaosSeed=42`), the dev panel, NEXT_PUBLIC_LABS_CHAOS=1 (CI e2e group),
 * or `setChaos({ enabled: true })` in tests.
 */
export interface ChaosConfig { enabled: boolean; seed: number; minDelayMs: number; maxDelayMs: number; dropRate: number }

const DEFAULTS: ChaosConfig = { enabled: false, seed: 1, minDelayMs: 30, maxDelayMs: 400, dropRate: 0.05 };
const STORAGE_KEY = "irep_labs_mock_chaos";

let config: ChaosConfig = { ...DEFAULTS, enabled: process.env.NEXT_PUBLIC_LABS_CHAOS === "1" };
let rand = mulberry32(config.seed);

/** Small fast seeded PRNG (public domain), so chaos runs are repeatable. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getChaos(): ChaosConfig {
  return config;
}

export function setChaos(next: Partial<ChaosConfig>): void {
  const seedChanged = next.seed !== undefined && next.seed !== config.seed;
  config = { ...config, ...next };
  if (seedChanged || next.enabled) rand = mulberry32(config.seed);
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ enabled: config.enabled, seed: config.seed })); } catch { /* not in a browser */ }
}

export function resetChaos(): void {
  config = { ...DEFAULTS };
  rand = mulberry32(config.seed);
}

/** Browser start-up: `?chaos=1&chaosSeed=N` wins, then the last choice in this tab. */
export function loadChaosFromBrowser(): ChaosConfig {
  try {
    const q = new URLSearchParams(window.location.search);
    if (q.has("chaos")) {
      setChaos({ enabled: q.get("chaos") === "1", seed: Number(q.get("chaosSeed") ?? DEFAULTS.seed) || DEFAULTS.seed });
    } else {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null") as { enabled: boolean; seed: number } | null;
      if (saved) setChaos(saved);
    }
  } catch { /* storage blocked */ }
  return config;
}

/** The next request's fate: how long it waits, and whether the connection drops. */
export function nextChaos(): { delayMs: number; drop: boolean } {
  if (!config.enabled) return { delayMs: 0, drop: false };
  const delayMs = Math.round(config.minDelayMs + rand() * (config.maxDelayMs - config.minDelayMs));
  return { delayMs, drop: rand() < config.dropRate };
}
