/**
 * The lab machine's side of a mock kernel: the files a kernel starts with (the home folder and the read-only
 * datasets), the notebook's folder as its working folder, and where the files it writes go back. Shared by the
 * notebook tabs' kernels (`handlers.ts`) and the assessment checker's fresh kernel (`machine/notebook-checks.ts`).
 */
import { normalize } from "../machine/fs";
import { HOME, type MockMachine } from "../machine/machine";
import type { KernelContext } from "./registry";

export function labKernelFiles(m: MockMachine, notebookPath: string): Pick<KernelContext, "files" | "home" | "cwd" | "onChanged"> {
  const files = (root: string, readOnly: boolean) => m.fs.exists(root)
    ? m.fs.descendants(root).filter((p) => m.fs.stat(p)?.type === "file").map((p) => ({ path: p, data: m.fs.stat(p)!.content, readOnly }))
    : [];
  const dir = notebookPath.includes("/") ? notebookPath.slice(0, notebookPath.lastIndexOf("/")) : "";
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  return {
    files: () => [...files(HOME, false), ...files("/datasets", true)],
    home: HOME,
    cwd: normalize(HOME, dir || ".", HOME),
    onChanged: (changes) => {
      const actor = m.system.actor(m.user);
      for (const { path, data } of changes) {
        if (!path.startsWith(`${HOME}/`)) continue;
        try {
          if (data === null) { if (m.fs.exists(path)) m.fs.remove(path, actor, { recursive: true }); continue; }
          let text: string;
          try { text = utf8.decode(data); } catch { text = Array.from(data, (b) => String.fromCharCode(b)).join(""); }   // binary (model.joblib): one char per byte
          const parent = path.slice(0, path.lastIndexOf("/"));
          if (!m.fs.exists(parent)) m.fs.mkdir(parent, actor, { parents: true });
          m.fs.write(path, text, actor);
        } catch { /* the student's own permissions say no: the real lab would refuse the same */ }
      }
    },
  };
}
