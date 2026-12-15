/**
 * Kubernetes completion, hover and schema hints for the YAML tab (monaco-yaml), on the Monaco this app serves from
 * /monaco/vs. Imported on demand when the YAML editor mounts, so neither the schema nor the language client is in any
 * route's first load. The YAML language worker is served from /monaco/yaml.worker.js (built by scripts/prepare-browser-assets.mjs).
 *
 * Monaco 0.55 takes the worker in `createWebWorker({ worker })` and no longer hands `createData` to it, while
 * monaco-yaml's worker manager (monaco-worker-manager 2) still passes only `label`/`createData` and its worker reads the
 * first two messages as "start" and "createData". So the editor seen by monaco-yaml creates the worker itself and sends
 * those two messages first; Monaco's own first message ("-please-ignore-") then reaches a started worker.
 */
import { configureMonacoYaml, type MonacoYaml } from "monaco-yaml";
import { K8S_SCHEMA } from "./k8sSchema";

type Monaco = typeof import("monaco-editor");
type WorkerOptions = Parameters<Monaco["editor"]["createWebWorker"]>[0] & { createData?: unknown };

let yaml: MonacoYaml | null = null;

function yamlWorker(createData: unknown): Worker {
  // Bundled by scripts/prepare-browser-assets.mjs: Turbopack would copy monaco-yaml's worker unbundled (bare imports).
  const worker = new Worker("/monaco/yaml.worker.js", { type: "module", name: "yaml" });
  worker.postMessage("start");
  worker.postMessage(createData);
  return worker;
}

export function setupYaml(monaco: Monaco): void {
  if (yaml) return;
  const editor = {
    ...monaco.editor,
    createWebWorker: (opts: WorkerOptions) => monaco.editor.createWebWorker({ ...opts, worker: yamlWorker(opts.createData) } as WorkerOptions),
  };
  yaml = configureMonacoYaml({ ...monaco, editor } as unknown as Parameters<typeof configureMonacoYaml>[0], {
    enableSchemaRequest: false,          // no fetching schemas from the internet
    validate: true,                      // schema hints only; Validate (the cluster's rules) is the judge
    completion: true,
    hover: true,
    format: {},                          // Format Document (prettier, in the worker)
    schemas: [{ uri: "https://irep.local/schemas/k8s-lab.json", fileMatch: ["**/*.yaml", "**/*.yml", "!**/*compose*.y*ml"], schema: K8S_SCHEMA as never }],
  });
}
