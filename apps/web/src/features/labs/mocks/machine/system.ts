/** Users, groups, services and packages of the mock machine. /etc/passwd and /etc/group follow every change. */
import type { Actor, MockFs } from "./fs";

export interface Service { active: boolean; enabled: boolean; port?: number; description: string; installed: boolean }

const KNOWN_PACKAGES: Record<string, { service?: { name: string; port?: number; description: string } }> = {
  nginx: { service: { name: "nginx", port: 80, description: "A high performance web server and a reverse proxy server" } },
  "apache2": { service: { name: "apache2", port: 80, description: "The Apache HTTP Server" } },
  tree: {}, curl: {}, git: {}, htop: {}, vim: {}, nano: {}, python3: {}, jq: {}, "net-tools": {}, zip: {}, unzip: {},
};

export class MockSystem {
  readonly users = new Map<string, { uid: number; group: string; home: string; shell: string }>();
  readonly groups = new Map<string, { gid: number; members: Set<string> }>();
  readonly services = new Map<string, Service>();
  readonly packages = new Set<string>(["bash", "coreutils", "tmux", "curl", "nano"]);
  private nextUid = 1001;

  constructor(private readonly fs: MockFs) {}

  actor(user: string): Actor {
    const u = this.users.get(user);
    const groups = [u?.group ?? user, ...[...this.groups].filter(([, g]) => g.members.has(user)).map(([name]) => name)];
    return { user, groups: [...new Set(groups)] };
  }

  addGroup(name: string, gid?: number): boolean {
    if (this.groups.has(name)) return false;
    const used = new Set([...this.groups.values()].map((g) => g.gid));
    let id = gid ?? 1001;
    while (used.has(id)) id += 1;
    this.groups.set(name, { gid: id, members: new Set() });
    this.sync();
    return true;
  }

  addUser(name: string, o: { uid?: number; createHome?: boolean; shell?: string } = {}): boolean {
    if (this.users.has(name)) return false;
    if (!this.groups.has(name)) this.addGroup(name, o.uid);
    const uid = o.uid ?? this.nextUid++;
    const home = name === "root" ? "/root" : `/home/${name}`;
    this.users.set(name, { uid, group: name, home, shell: o.shell ?? "/bin/bash" });
    if (o.createHome && !this.fs.exists(home)) {
      this.fs.mkdir(home, { user: "root", groups: ["root"] }, { parents: true, mode: 0o750 });
      this.fs.chown(home, name, name);
    }
    this.sync();
    return true;
  }

  addToGroup(user: string, group: string): void {
    this.groups.get(group)!.members.add(user);
    this.sync();
  }

  inGroup(user: string, group: string): boolean {
    return this.users.get(user)?.group === group || !!this.groups.get(group)?.members.has(user);
  }

  addService(name: string, s: Partial<Service> & { description: string }): void {
    this.services.set(name, { active: false, enabled: false, installed: true, ...s });
  }

  /** apt install: returns false for unknown packages. */
  install(pkg: string): boolean {
    const known = KNOWN_PACKAGES[pkg];
    if (!known) return false;
    this.packages.add(pkg);
    if (known.service && !this.services.has(known.service.name)) {
      // Ubuntu starts and enables a service when its package is installed.
      this.addService(known.service.name, { description: known.service.description, port: known.service.port, active: true, enabled: true });
      if (pkg === "nginx") this.fs.mkdir("/var/www/html", { user: "root", groups: ["root"] }, { parents: true });
      if (pkg === "nginx") this.fs.write("/var/www/html/index.nginx-debian.html", "<h1>Welcome to nginx!</h1>\n");
    }
    return true;
  }

  /** Ports with something listening on them (services only; containers and NodePorts are added by the machine). */
  servicePorts(): Map<number, string> {
    const out = new Map<number, string>();
    for (const [name, s] of this.services) if (s.active && s.port) out.set(s.port, name);
    return out;
  }

  /** Rewrite /etc/passwd and /etc/group from the user and group tables. */
  sync(): void {
    const passwd = [...this.users].sort((a, b) => a[1].uid - b[1].uid)
      .map(([n, u]) => `${n}:x:${u.uid}:${this.groups.get(u.group)?.gid ?? u.uid}::${u.home}:${u.shell}`);
    const group = [...this.groups].sort((a, b) => a[1].gid - b[1].gid)
      .map(([n, g]) => `${n}:x:${g.gid}:${[...g.members].join(",")}`);
    if (this.fs.exists("/etc")) {
      this.fs.write("/etc/passwd", `${passwd.join("\n")}\n`);
      this.fs.write("/etc/group", `${group.join("\n")}\n`);
    }
  }
}
