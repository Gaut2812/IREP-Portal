#!/usr/bin/env node
/**
 * Labs bundle check (labs plan v1.5 §8.2 rule 7; risks 1 and 4). Run after `pnpm build`:
 *
 *   node scripts/labs-bundle-check.mjs
 *
 * 1. Budget: each light lab route loads at most 120 KB gzipped of JavaScript beyond the chunks every route shares
 *    (the plan's 200 KB counted Next's own router until Next's internal pages were left out of "shared"; the lab
 *    routes measured 82-94 KB then, so 120 KB keeps the room the plan meant).
 * 2. Heavy libraries (Monaco, React Flow, xterm) are not in those routes' first load: they must be dynamic imports.
 * 3. No mock code in a production build: no chunk contains the mock layer's marker unless NEXT_PUBLIC_USE_MOCKS=true.
 *    The setting is read the way `next build` reads it (the shell, then .env.production.local, .env.local,
 *    .env.production, .env), so a build that took mocks from .env.local is reported as a mocks build, not as a leak.
 *
 * Route chunks come from each page's client reference manifest (`.next/server/app/<route>/page_client-reference-manifest.js`),
 * which lists the chunks loaded with the page (async: false). "Shared" = the root main files plus chunks every page loads.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { gzipSync } from "node:zlib";

const NEXT = join(process.cwd(), ".next");
const BUDGET_KB = 120;

/** Lab routes held to the budget. Workspaces load the heavy tools on demand, so they are checked for markers only. */
const LIGHT_ROUTES = ["/student/labs", "/trainer/labs"];   // 29 Virtual labs, 50 Lab board
const WORKSPACE_ROUTES = ["/student/labs/sessions/[id]", "/student/labs/assessments/[id]"];   // planned (M4, M6)

const HEAVY = [
  { name: "Monaco editor", re: /monaco-editor|\.monaco-scrollable-element|MonacoEnvironment/ },
  { name: "React Flow (@xyflow)", re: /react-flow__|@xyflow/ },
  { name: "xterm", re: /xterm-helper-textarea|xterm-screen/ },
];
const MOCK_MARKER = "irep-labs-mock-layer";

const errors = [];
const notes = [];

// The env `next build` used: @next/env is Next's own loader (a dependency of `next`, so resolved through it).
const shellMocks = process.env.NEXT_PUBLIC_USE_MOCKS;   // before loadEnvConfig, which writes the files' values into process.env
const nextRequire = createRequire(createRequire(import.meta.url).resolve("next/package.json"));
const { loadEnvConfig } = nextRequire("@next/env");
const { combinedEnv, loadedEnvFiles } = loadEnvConfig(process.cwd(), false, { info: () => {}, error: console.error });
const mocksBuild = combinedEnv.NEXT_PUBLIC_USE_MOCKS === "true";
const mocksFrom = shellMocks !== undefined ? "the shell"
  : loadedEnvFiles.find((f) => /^\s*NEXT_PUBLIC_USE_MOCKS\s*=/m.test(f.contents))?.path ?? "the environment";

if (!existsSync(join(NEXT, "build-manifest.json"))) {
  console.error("labs-bundle-check: no .next build found. Run `pnpm build` first.");
  process.exit(2);
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** route -> Set of chunk paths relative to .next (e.g. "static/chunks/abc.js") */
function routeChunks() {
  const appDir = join(NEXT, "server", "app");
  const map = new Map();
  for (const file of walk(appDir).filter((f) => f.endsWith("page_client-reference-manifest.js"))) {
    const src = readFileSync(file, "utf8");
    const m = src.match(/__RSC_MANIFEST\["([^"]+)"\]\s*=\s*(\{[\s\S]*\});?\s*$/);
    if (!m) continue;
    const manifest = JSON.parse(m[2]);
    const route = m[1].replace(/\/page$/, "") || "/";
    const chunks = new Set();
    for (const mod of Object.values(manifest.clientModules ?? {})) {
      if (mod.async) continue;
      for (const c of mod.chunks ?? []) chunks.add(c.replace(/^\/_next\//, ""));
    }
    map.set(route, chunks);
  }
  return map;
}

const gz = new Map();
const gzSize = (chunk) => {
  if (!gz.has(chunk)) {
    const p = join(NEXT, chunk);
    gz.set(chunk, existsSync(p) ? gzipSync(readFileSync(p)).length : 0);
  }
  return gz.get(chunk);
};
const text = (chunk) => {
  const p = join(NEXT, chunk);
  return existsSync(p) ? readFileSync(p, "utf8") : "";
};

const routes = routeChunks();
const buildManifest = JSON.parse(readFileSync(join(NEXT, "build-manifest.json"), "utf8"));
const shared = new Set([...(buildManifest.rootMainFiles ?? []), ...(buildManifest.polyfillFiles ?? [])]);
// Next's internal pages (/_global-error, /_not-found) are not routes anyone navigates to: /_global-error loads one chunk,
// so counting it would leave the framework's own router (~100 KB) out of "shared" and bill it to every lab route.
const all = [...routes].filter(([route]) => !route.startsWith("/_")).map(([, chunks]) => chunks);
if (all.length) for (const c of all[0]) if (all.every((s) => s.has(c))) shared.add(c);

function checkRoute(route, { budget }) {
  const chunks = routes.get(route);
  if (!chunks) {
    notes.push(`${route}: not built yet (skipped)`);
    return;
  }
  const extra = [...chunks].filter((c) => !shared.has(c));
  const kb = extra.reduce((n, c) => n + gzSize(c), 0) / 1024;
  for (const h of HEAVY) {
    const hit = extra.find((c) => h.re.test(text(c)));
    if (hit) errors.push(`${route}: ${h.name} is in the first load (${hit}). Load it with a dynamic import.`);
  }
  if (budget && kb > BUDGET_KB) errors.push(`${route}: ${kb.toFixed(1)} KB gzipped beyond shared chunks (budget ${BUDGET_KB} KB).`);
  notes.push(`${route}: ${kb.toFixed(1)} KB gzipped beyond shared chunks${budget ? ` (budget ${BUDGET_KB} KB)` : ""}`);
}

for (const r of LIGHT_ROUTES) checkRoute(r, { budget: true });
for (const r of WORKSPACE_ROUTES) checkRoute(r, { budget: false });

if (mocksBuild) {
  notes.push(`mocks build (NEXT_PUBLIC_USE_MOCKS=true from ${mocksFrom}): the no-mock-code check is skipped. `
    + "For a production check run: NEXT_PUBLIC_USE_MOCKS=false pnpm build && NEXT_PUBLIC_USE_MOCKS=false node scripts/labs-bundle-check.mjs");
} else {
  const staticDir = join(NEXT, "static");
  for (const f of walk(staticDir).filter((p) => p.endsWith(".js"))) {
    if (readFileSync(f, "utf8").includes(MOCK_MARKER)) errors.push(`Mock layer found in the production build: ${relative(NEXT, f)}`);
  }
}

for (const n of notes) console.log(`labs-bundle-check: ${n}`);
if (errors.length) {
  for (const e of errors) console.error(`labs-bundle-check: FAIL ${e}`);
  process.exit(1);
}
console.log("labs-bundle-check: OK");
