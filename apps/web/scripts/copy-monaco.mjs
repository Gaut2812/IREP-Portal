// Copies the Monaco editor (coding lab) into public/monaco/vs so the browser loads it from this
// server instead of cdn.jsdelivr.net (3.6 MB; tens of seconds on a slow network, and no CDN needed on site).
// Runs before `next dev` and `next build`. public/monaco is gitignored.
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve("monaco-editor/package.json"));
const { version } = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
const target = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "monaco");
const stamp = join(target, "VERSION");

if (existsSync(stamp) && readFileSync(stamp, "utf8").trim() === version) process.exit(0);
cpSync(join(pkgDir, "min", "vs"), join(target, "vs"), { recursive: true });
writeFileSync(stamp, version);
console.log(`monaco-editor ${version} copied to public/monaco/vs`);
