/** Docker engine of the mock machine: images, containers, a fixed set of pullable images. */
import { mockNow } from "../clock";

export interface Image {
  repo: string; tag: string; id: string; sizeMb: number; created: number;
  /** Built images: the EXPOSEd port, and the app's routes (path -> body) read from app.py in the build context. */
  port?: number; routes?: Record<string, string>;
}
export interface Container {
  id: string; name: string; image: string; command: string; status: "running" | "exited";
  ports: Array<{ host: number; container: number }>; created: number; logs: string[];
}

/** Images "on Docker Hub" for the mock. Anything else fails to pull, as an unknown repository does. */
export const PULLABLE: Record<string, { sizeMb: number; command: string; port?: number }> = {
  nginx: { sizeMb: 192, command: "/docker-entrypoint.sh nginx -g 'daemon off;'", port: 80 },
  httpd: { sizeMb: 148, command: "httpd-foreground", port: 80 },
  busybox: { sizeMb: 4, command: "sh" },
  alpine: { sizeMb: 8, command: "/bin/sh" },
  redis: { sizeMb: 117, command: "docker-entrypoint.sh redis-server", port: 6379 },
  postgres: { sizeMb: 438, command: "docker-entrypoint.sh postgres", port: 5432 },
  python: { sizeMb: 125, command: "python3" },
  node: { sizeMb: 155, command: "docker-entrypoint.sh node" },
  "hello-world": { sizeMb: 0.01, command: "/hello" },
};

export function parseImageRef(ref: string): { repo: string; tag: string } {
  const at = ref.lastIndexOf(":");
  return at > ref.lastIndexOf("/") && at > 0 ? { repo: ref.slice(0, at), tag: ref.slice(at + 1) } : { repo: ref, tag: "latest" };
}
export const imageKey = (ref: string) => {
  const { repo, tag } = parseImageRef(ref);
  return `${repo}:${tag}`;
};

/** Deterministic short hex id from a string (no randomness in mocks). */
export function hexId(seed: string, len = 12): string {
  let h1 = 0x811c9dc5;
  let out = "";
  for (let round = 0; out.length < len; round++) {
    for (let i = 0; i < seed.length; i++) h1 = Math.imul(h1 ^ seed.charCodeAt(i), 16777619) >>> 0;
    h1 = Math.imul(h1 ^ round, 16777619) >>> 0;
    out += h1.toString(16).padStart(8, "0");
  }
  return out.slice(0, len);
}

/** Flask-style routes: `@app.route("/x")` (or `.get`) and the first `return` after it. The body is the literal returned. */
export function appRoutes(source: string | undefined): Record<string, string> | undefined {
  if (!source) return undefined;
  const routes: Record<string, string> = {};
  const re = /@app\.(?:route|get)\(\s*["']([^"']+)["'][^)]*\)[\s\S]*?\breturn\s+(.+)/g;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    const value = m[2].trim();
    const str = /^(["'])(.*)\1$/.exec(value);
    routes[m[1]] = str ? str[2] : value;
  }
  return Object.keys(routes).length ? routes : undefined;
}

export class MockDocker {
  readonly images = new Map<string, Image>();
  readonly containers = new Map<string, Container>();
  private seq = 0;

  hasImage(ref: string): boolean {
    return this.images.has(imageKey(ref));
  }

  /** Pull; returns false when the repository is unknown. */
  pull(ref: string): boolean {
    const { repo, tag } = parseImageRef(ref);
    const base = PULLABLE[repo];
    if (!base) return false;
    const key = `${repo}:${tag}`;
    if (!this.images.has(key)) this.images.set(key, { repo, tag, id: hexId(`img:${key}`), sizeMb: base.sizeMb, created: mockNow() - 9 * 24 * 3600_000 });
    return true;
  }

  /** `context` reads a file from the build context (relative path), for COPY'd app code. */
  build(tag: string, dockerfile: string, context: (rel: string) => string | undefined = () => undefined): { ok: true; image: Image; steps: string[] } | { ok: false; error: string } {
    const lines = dockerfile.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    const from = lines.find((l) => /^FROM\s/i.test(l));
    if (!from) return { ok: false, error: "failed to solve: no FROM instruction in Dockerfile" };
    const baseRef = from.split(/\s+/)[1];
    if (!this.hasImage(baseRef) && !this.pull(baseRef)) {
      return { ok: false, error: `failed to solve: ${baseRef}: failed to resolve source metadata: pull access denied, repository does not exist` };
    }
    const { repo, tag: t } = parseImageRef(tag);
    const base = this.images.get(imageKey(baseRef))!;
    const expose = lines.map((l) => /^EXPOSE\s+(\d+)/i.exec(l)).find(Boolean);
    const routes = appRoutes(context("app.py"));
    const image: Image = {
      repo, tag: t, id: hexId(`build:${tag}:${dockerfile}`), sizeMb: Math.round(base.sizeMb + 3), created: mockNow(),
      ...(expose ? { port: Number(expose[1]) } : {}), ...(routes ? { routes } : {}),
    };
    this.images.set(`${repo}:${t}`, image);
    return { ok: true, image, steps: lines.map((l, i) => `#${i + 1} [${i + 1}/${lines.length}] ${l}`) };
  }

  run(o: { image: string; name?: string; ports: Array<{ host: number; container: number }>; detach: boolean }): Container {
    const n = ++this.seq;
    const name = o.name ?? `lab_container_${n}`;
    const { repo } = parseImageRef(o.image);
    const base = PULLABLE[repo];
    const longLived = !!base?.port || !PULLABLE[repo];
    const c: Container = {
      id: hexId(`ctr:${name}:${n}`, 64), name, image: o.image, command: base?.command ?? "/app/start", status: longLived ? "running" : "exited",
      ports: o.ports, created: mockNow(),
      logs: repo === "hello-world"
        ? ["", "Hello from Docker!", "This message shows that your installation appears to be working correctly."]
        : repo === "nginx" ? ["/docker-entrypoint.sh: Configuration complete; ready for start up", "start worker processes"] : [`${name} started`],
    };
    this.containers.set(name, c);
    return c;
  }

  find(nameOrId: string): Container | undefined {
    return this.containers.get(nameOrId) ?? [...this.containers.values()].find((c) => c.id.startsWith(nameOrId));
  }

  /** Host ports published by running containers. */
  publishedPorts(): Map<number, Container> {
    const out = new Map<number, Container>();
    for (const c of this.containers.values()) if (c.status === "running") for (const p of c.ports) out.set(p.host, c);
    return out;
  }
}
