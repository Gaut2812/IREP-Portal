// Serves browser-side engines from this app instead of a public CDN. Runs before `next dev` and `next build`;
// public/monaco and public/pglite are gitignored.
//  - Monaco (coding lab, lab workspace): the whole min/vs AMD tree into public/monaco/vs (3.6 MB; tens of seconds from
//    cdn.jsdelivr.net on a slow network).
//  - monaco-yaml's language worker (Kubernetes YAML tab) bundled into public/monaco/yaml.worker.js: the package ships it
//    with bare imports, and Turbopack copies a `new Worker(new URL(...))` file as is instead of bundling it.
//    Both are skipped when the copied versions already match.
//  - PGlite (SQL lab): engine, WebAssembly and data files on the same origin.
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const pub = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const versionOf = (pkg) => JSON.parse(readFileSync(require.resolve(`${pkg}/package.json`), "utf8")).version;

const monaco = join(pub, "monaco");
const stamp = join(monaco, "VERSION");
const version = `monaco-editor ${versionOf("monaco-editor")}, monaco-yaml ${versionOf("monaco-yaml")}, yaml worker 1`;
if (!(existsSync(stamp) && existsSync(join(monaco, "yaml.worker.js")) && readFileSync(stamp, "utf8").trim() === version)) {
  cpSync(join(dirname(require.resolve("monaco-editor/package.json")), "min", "vs"), join(monaco, "vs"), { recursive: true });
  const { build } = await import("esbuild");
  await build({
    entryPoints: [require.resolve("monaco-yaml/yaml.worker.js")],
    outfile: join(monaco, "yaml.worker.js"),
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
}

cpSync(dirname(require.resolve("@electric-sql/pglite")), join(pub, "pglite"), { recursive: true });
