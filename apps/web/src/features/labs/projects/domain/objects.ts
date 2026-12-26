import type { Bridge } from "./bridge";
import { q } from "./bridge";
import { choose } from "./Choice";
import { downloadFile, uploadFiles } from "./docs";

/** Send files to an object store. A name that is taken is replaced only after the student says so. `put` takes a file in the workspace. */
export async function sendObjects(bridge: Bridge, files: File[], where: string, taken: (name: string) => Promise<string[]>, put: (path: string, key: string) => Promise<unknown>, notify: (text: string) => void) {
  const folder = ".irep/upload/" + Date.now();
  for (const f of files) {
    const names = await taken(f.name);
    let key = f.name;
    while (names.includes(key)) {
      const answer = await choose({ title: "An object with this name already exists", text: `“${key}” in ${where} stays as it is unless you replace it.`, name: key,
        answers: [{ key: "replace", label: "Replace existing object", danger: true }, { key: "rename", label: "Upload with this name", named: true }] });
      if (!answer) { key = ""; break; }
      if (answer.key === "replace") break;
      key = answer.name;
    }
    if (!key) continue;
    const [path] = await uploadFiles(bridge, [f], folder, notify);
    await put(path, key);
  }
  await bridge.run("rm -rf " + q(folder));
  notify("");
}
/** Copy an object into the workspace with the provider's own command, give it to the browser, and tidy up. */
export async function fetchObject(bridge: Bridge, key: string, get: (path: string) => string) {
  const folder = ".irep/download/" + Date.now(), path = folder + "/" + (key.split("/").at(-1) || "object");
  try {
    await bridge.run(`mkdir -p ${q(folder)} && ${get(path)}`, 170);
    await downloadFile(bridge, path);
  } finally {
    await bridge.run("rm -rf " + q(folder)).catch(() => {});
  }
}
