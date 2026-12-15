// Serve the lockfile's Monaco distribution locally, including language workers.
// @monaco-editor/react otherwise fetches a different editor from a public CDN.
import { cpSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";

const require = createRequire(import.meta.url);
const editor = require.resolve("monaco-editor", { paths: [require.resolve("@monaco-editor/react")] });
cpSync(dirname(editor), "public/monaco/vs", { recursive: true });

// Keep the executable engine, WebAssembly and data files on the same origin.
cpSync(dirname(require.resolve("@electric-sql/pglite")), "public/pglite", { recursive: true });
