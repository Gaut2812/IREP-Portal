/** Lists the files under the lab's home folder through the tree endpoint (works in assessments too). */
import { labsApi } from "../../api/endpoints";

export async function listHomeFiles(sessionId: string, maxDepth = 4): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string, depth: number) => {
    const { entries } = await labsApi.tree(sessionId, dir);
    for (const e of entries) {
      const path = dir ? `${dir}/${e.name}` : e.name;
      if (e.type === "file") out.push(path);
      else if (depth < maxDepth && !e.name.startsWith(".")) await walk(path, depth + 1);
    }
  };
  await walk("", 0);
  return out;
}
