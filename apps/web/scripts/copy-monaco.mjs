// Copies the Monaco editor (coding lab) into public/monaco/vs so the browser loads it from this
// server instead of cdn.jsdelivr.net (3.6 MB; tens of seconds on a slow network, and no CDN needed on site).
// Also bundles monaco-yaml's language worker (Kubernetes YAML tab) into public/monaco/yaml.worker.js: the package
// ships it with bare imports, and Turbopack copies a `new Worker(new URL(...))` file as is instead of bundling it,
// so the browser could not load it from the Next build.
// Runs before `next dev` and `next build`. public/monaco is gitignored.
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const versionOf = (pkg) => JSON.parse(readFileSync(require.resolve(`${pkg}/package.json`), "utf8")).version;
const pkgDir = dirname(require.resolve("monaco-editor/package.json"));
const target = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "monaco");
const stamp = join(target, "VERSION");
const version = `monaco-editor ${versionOf("monaco-editor")}, monaco-yaml ${versionOf("monaco-yaml")}, yaml worker 1`;

if (existsSync(stamp) && existsSync(join(target, "yaml.worker.js")) && readFileSync(stamp, "utf8").trim() === version) process.exit(0);

cpSync(join(pkgDir, "min", "vs"), join(target, "vs"), { recursive: true });

const { build } = await import("esbuild");
await build({
  entryPoints: [require.resolve("monaco-yaml/yaml.worker.js")],
  outfile: join(target, "yaml.worker.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2020",
  minify: true,
  legalComments: "linked",
  logLevel: "warning",
});

writeFileSync(stamp, version);
console.log(`${version}: copied to public/monaco`);
