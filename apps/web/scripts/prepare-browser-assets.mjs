// Serves browser-side engines from this app instead of a public CDN. Runs before `next dev` and `next build`;
// public/monaco and public/pglite are gitignored.
//  - Monaco (coding lab): the whole min/vs AMD tree into public/monaco/vs (3.6 MB; tens of seconds from
//    cdn.jsdelivr.net on a slow network). Skipped when the copied version already matches.
//  - PGlite (SQL lab): engine, WebAssembly and data files on the same origin.
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const pub = join(dirname(fileURLToPath(import.meta.url)), "..", "public");

const monacoDir = dirname(require.resolve("monaco-editor/package.json", { paths: [require.resolve("@monaco-editor/react")] }));
const { version } = JSON.parse(readFileSync(join(monacoDir, "package.json"), "utf8"));
const stamp = join(pub, "monaco", "VERSION");
if (!(existsSync(stamp) && readFileSync(stamp, "utf8").trim() === version)) {
  cpSync(join(monacoDir, "min", "vs"), join(pub, "monaco", "vs"), { recursive: true });
  writeFileSync(stamp, version);
  console.log(`monaco-editor ${version} copied to public/monaco/vs`);
}

cpSync(dirname(require.resolve("@electric-sql/pglite")), join(pub, "pglite"), { recursive: true });
