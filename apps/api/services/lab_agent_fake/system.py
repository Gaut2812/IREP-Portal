"""The fake agent's Linux system (labs plan M5): users, groups, services, packages and a few folders outside the
home folder (/srv, /opt, /tmp, /var/www, /etc), all in memory. Development and tests only; nothing here runs a
real command. The fake shell mixes these commands in; `sudo` runs one command as root.

State lives in `MockMachine.system`:
  users     {name: {uid, home, shell}}           (the student is implicit, uid 1000)
  groups    {name: [members]}
  gids      {name: gid}
  services  {name: {active, enabled}}
  root      {"/abs/path": {type, mode, owner, group, content}}   outside the home folder
"""
import posixpath
from typing import Dict, List, Optional, Tuple

from services.lab_agent_fake import cluster as k8s

SERVICES = {"ssh": {"active": True, "enabled": True}, "cron": {"active": True, "enabled": True}}
PACKAGES_WITH_SERVICE = {"nginx": "nginx", "apache2": "apache2", "openssh-server": "ssh", "mysql-server": "mysql",
                         "redis-server": "redis-server", "docker.io": "docker"}
SERVICE_PORTS = {"nginx": 80, "apache2": 80, "ssh": 22, "mysql": 3306, "redis-server": 6379}
OS_RELEASE = 'PRETTY_NAME="Ubuntu 24.04.1 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\n'
ROOT_AWARE = ("mkdir", "touch", "chmod", "chown", "chgrp", "rm", "ls", "cat", "stat", "rmdir")


def default_system(user: str) -> Dict:
    def d(mode=0o755, owner="root", group="root"):
        return {"type": "dir", "mode": mode, "owner": owner, "group": group, "content": ""}
    root = {"/": d(), "/srv": d(), "/opt": d(), "/tmp": d(0o1777), "/var": d(), "/var/www": d(), "/etc": d(),
            "/home": d(), "/root": d(0o700)}
    root["/etc/os-release"] = {"type": "file", "mode": 0o644, "owner": "root", "group": "root", "content": OS_RELEASE}
    for name in ("passwd", "group"):                   # their text is built from the users and groups when read
        root[f"/etc/{name}"] = {"type": "file", "mode": 0o644, "owner": "root", "group": "root", "content": ""}
    root["/etc/shadow"] = {"type": "file", "mode": 0o640, "owner": "root", "group": "shadow", "content": ""}
    return {"users": {}, "groups": {}, "gids": {}, "services": {k: dict(v) for k, v in SERVICES.items()}, "root": root}


def mode_string(entry: Dict) -> str:
    m = entry["mode"]
    out = "d" if entry["type"] == "dir" else "-"
    for shift, special, ch in ((6, 0o4000, "s"), (3, 0o2000, "s"), (0, 0o1000, "t")):
        bits = (m >> shift) & 7
        x = bits & 1
        out += ("r" if bits & 4 else "-") + ("w" if bits & 2 else "-")
        if m & special:
            out += ch if x else ch.upper()
        else:
            out += "x" if x else "-"
    return out


class SystemCommands:
    """Mixed into the fake Shell. Needs self.m (the MockMachine), self.user and self.as_root."""

    m = None
    as_root = False

    # -- helpers -------------------------------------------------------------------------------
    @property
    def sysstate(self) -> Dict:
        return self.m.system

    def _who(self) -> str:
        return "root" if self.as_root else self.user

    def _is_root_path(self, p: str) -> bool:
        home = f"/home/{self.user}"
        return p.startswith("/") and not (p == home or p.startswith(home + "/"))

    def _abs(self, p: str) -> str:
        return posixpath.normpath(p) if p != "/" else "/"

    def _known_user(self, name: str) -> bool:
        return name in (self.user, "root") or name in self.sysstate["users"]

    def _known_group(self, name: str) -> bool:
        return name in (self.user, "root", "sudo") or name in self.sysstate["groups"]

    def _need_root(self, cmd: str) -> Optional[str]:
        return None if self.as_root else f"{cmd}: Permission denied (try: sudo {cmd} ...)"

    def _can_write(self, parent: Dict, parent_path: str) -> bool:
        return self.as_root or parent_path == "/tmp" or parent.get("owner") == self.user

    def read_text(self, path: str) -> Optional[str]:
        """A file's text, for kubectl apply -f and docker build (home or the folders outside it)."""
        if self._is_root_path(path):
            e = self.sysstate["root"].get(self._abs(path))
            return e["content"] if e and e["type"] == "file" else None
        rel = self.resolve(path)
        return self.home.get(rel) if rel is not None else None

    def _call(self, argv: List[str]) -> Tuple[str, bool]:
        name, args = argv[0], argv[1:]
        if self.m is not None and name in ROOT_AWARE and any(self._is_root_path(a) for a in args if not a.startswith("-")):
            return self._root_cmd(name, args)
        fn = getattr(self, "cmd_" + name.replace("-", "_"), None) if name.replace("-", "").isalnum() else None
        if fn is None:
            return f"{name}: command not found", False
        return fn(args)

    # -- sudo and users -------------------------------------------------------------------------
    def cmd_sudo(self, a):
        if not a:
            return "usage: sudo command", False
        if a[0] in ("-i", "-s", "su", "bash"):
            return "sudo: a root shell is not available in this practice terminal; put sudo before each command", False
        if self.m is None:
            return "sudo: not available here", False
        was, self.as_root = self.as_root, True
        try:
            return self._call(a)
        finally:
            self.as_root = was

    def cmd_useradd(self, a, cmd="useradd"):
        err = self._need_root(cmd)
        if err:
            return err, False
        names = k8s._positional(a, takes_value=("-d", "--home", "-s", "--shell", "-G", "--groups", "-g", "-u", "-c"))
        if not names:
            return f"Usage: {cmd} [options] LOGIN", False
        name = names[0]
        if self._known_user(name):
            return f"{cmd}: user '{name}' already exists", False
        groups = (k8s._flag(a, "-G", "--groups") or "").split(",") if k8s._flag(a, "-G", "--groups") else []
        for g in groups:
            if not self._known_group(g):
                return f"{cmd}: group '{g}' does not exist", False
        st = self.sysstate
        uid = 1001 + len(st["users"])
        home = k8s._flag(a, "-d", "--home") or f"/home/{name}"
        st["users"][name] = {"uid": uid, "home": home, "shell": k8s._flag(a, "-s", "--shell") or "/bin/sh"}
        st["groups"].setdefault(name, [])
        st["gids"].setdefault(name, 1001 + len(st["gids"]))
        for g in groups:
            st["groups"].setdefault(g, [])
            if name not in st["groups"][g]:
                st["groups"][g].append(name)
        if "-m" in a or "--create-home" in a or cmd == "adduser":
            st["root"][home] = {"type": "dir", "mode": 0o750, "owner": name, "group": name, "content": ""}
        return (f"Adding user `{name}' ...\nCreating home directory `{home}' ..." if cmd == "adduser" else ""), True

    def cmd_adduser(self, a):
        return self.cmd_useradd(a, "adduser")

    def cmd_groupadd(self, a):
        err = self._need_root("groupadd")
        if err:
            return err, False
        names = [x for x in a if not x.startswith("-")]
        if not names:
            return "Usage: groupadd [options] GROUP", False
        if self._known_group(names[0]):
            return f"groupadd: group '{names[0]}' already exists", False
        self.sysstate["groups"][names[0]] = []
        self.sysstate["gids"][names[0]] = 1001 + len(self.sysstate["gids"])
        return "", True

    def cmd_usermod(self, a):
        err = self._need_root("usermod")
        if err:
            return err, False
        groups = k8s._flag(a, "-G", "--groups") or k8s._flag(a, "-aG")
        names = k8s._positional(a, takes_value=("-G", "--groups", "-aG", "-d", "-s", "-g", "-l"))
        if not names or not groups:
            return "Usage: usermod -aG GROUP[,GROUP] LOGIN", False
        user = names[-1]
        if not self._known_user(user):
            return f"usermod: user '{user}' does not exist", False
        append = "-a" in a or "-aG" in a or "--append" in a
        st = self.sysstate
        for g in groups.split(","):
            if not self._known_group(g):
                return f"usermod: group '{g}' does not exist", False
        if not append:
            for members in st["groups"].values():
                if user in members:
                    members.remove(user)
        for g in groups.split(","):
            members = st["groups"].setdefault(g, [])
            if user not in members:
                members.append(user)
        return "", True

    def cmd_gpasswd(self, a):
        if len(a) == 3 and a[0] == "-a":
            out, ok = self.cmd_usermod(["-aG", a[2], a[1]])
            return (out or f"Adding user {a[1]} to group {a[2]}"), ok
        return "Usage: gpasswd -a USER GROUP", False

    def cmd_userdel(self, a):
        err = self._need_root("userdel")
        if err:
            return err, False
        names = [x for x in a if not x.startswith("-")]
        if not names or names[0] not in self.sysstate["users"]:
            return f"userdel: user '{names[0] if names else ''}' does not exist", False
        del self.sysstate["users"][names[0]]
        for members in self.sysstate["groups"].values():
            if names[0] in members:
                members.remove(names[0])
        return "", True

    def cmd_groupdel(self, a):
        err = self._need_root("groupdel")
        if err:
            return err, False
        if not a or a[0] not in self.sysstate["groups"]:
            return f"groupdel: group '{a[0] if a else ''}' does not exist", False
        del self.sysstate["groups"][a[0]]
        return "", True

    def cmd_passwd(self, a):
        if a and a[0] != self.user and not self.as_root:
            return "passwd: You may not view or modify password information for " + a[0] + ".", False
        return "passwd: password updated successfully", True

    def _groups_of(self, user: str) -> List[str]:
        own = [user] + (["sudo"] if user == self.user else [])
        return own + [g for g, members in self.sysstate["groups"].items() if user in members and g not in own]

    def _gid(self, g: str) -> int:
        return {self.user: 1000, "root": 0, "sudo": 27}.get(g, self.sysstate["gids"].get(g, 1000))

    def cmd_id(self, a):
        names = [x for x in a if not x.startswith("-")]
        user = names[0] if names else self._who()
        if not self._known_user(user):
            return f"id: '{user}': no such user", False
        if "-nG" in a or ("-G" in a and "-n" in a):
            return " ".join(self._groups_of(user) if user != "root" else ["root"]), True
        uid = {self.user: 1000, "root": 0}[user] if user in (self.user, "root") else self.sysstate["users"][user]["uid"]
        gs = self._groups_of(user) if user != "root" else ["root"]
        return f"uid={uid}({user}) gid={self._gid(gs[0])}({gs[0]}) groups=" + ",".join(f"{self._gid(g)}({g})" for g in gs), True

    def cmd_groups(self, a):
        user = a[0] if a else self._who()
        if not self._known_user(user):
            return f"groups: '{user}': no such user", False
        return (f"{user} : " if a else "") + " ".join(self._groups_of(user)), True

    def cmd_getent(self, a):
        if len(a) < 2 or a[0] not in ("group", "passwd"):
            return "Usage: getent group|passwd NAME", False
        st = self.sysstate
        if a[0] == "group":
            if not self._known_group(a[1]):
                return "", False
            return f"{a[1]}:x:{self._gid(a[1])}:{','.join(st['groups'].get(a[1], []))}", True
        if not self._known_user(a[1]):
            return "", False
        u = st["users"].get(a[1]) or {"uid": 1000, "home": f"/home/{a[1]}", "shell": "/bin/bash"}
        return f"{a[1]}:x:{u['uid']}:{u['uid']}::{u['home']}:{u['shell']}", True

    # -- packages and services ----------------------------------------------------------------
    def cmd_apt(self, a):
        if a[:1] == ["update"]:
            return (self._need_root("apt") or "Reading package lists... Done"), self.as_root
        if a[:1] not in (["install"], ["remove"]):
            return "apt: this practice terminal supports apt update, apt install and apt remove", False
        err = self._need_root("apt")
        if err:
            return "E: Could not open lock file /var/lib/dpkg/lock-frontend - open (13: Permission denied)", False
        pkgs = [x for x in a[1:] if not x.startswith("-")]
        if not pkgs:
            return "E: No packages given", False
        out = ["Reading package lists... Done"]
        for p in pkgs:
            svc = PACKAGES_WITH_SERVICE.get(p)
            if a[0] == "install":
                if svc:
                    self.sysstate["services"].setdefault(svc, {"active": True, "enabled": True})
                out.append(f"Setting up {p} ...")
            else:
                if svc:
                    self.sysstate["services"].pop(svc, None)
                out.append(f"Removing {p} ...")
        return "\n".join(out), True

    def cmd_apt_get(self, a):
        return self.cmd_apt(a)

    def cmd_systemctl(self, a):
        verbs = ("start", "stop", "restart", "enable", "disable", "status", "is-active", "is-enabled", "reload")
        if not a or a[0] not in verbs or len(a) < 2:
            return "Usage: systemctl start|stop|restart|enable|disable|status|is-active|is-enabled UNIT", False
        verb, now = a[0], "--now" in a
        units = [x.removesuffix(".service") for x in a[1:] if not x.startswith("-")]
        out = []
        for u in units:
            svc = self.sysstate["services"].get(u)
            if svc is None:
                return f"Unit {u}.service could not be found." if verb == "status" else f"Failed to {verb} {u}.service: Unit {u}.service not found.", False
            if verb == "is-active":
                return ("active" if svc["active"] else "inactive"), svc["active"]
            if verb == "is-enabled":
                return ("enabled" if svc["enabled"] else "disabled"), svc["enabled"]
            if verb == "status":
                out.append(f"● {u}.service\n     Loaded: loaded (/lib/systemd/system/{u}.service; {'enabled' if svc['enabled'] else 'disabled'})\n"
                           f"     Active: {'active (running)' if svc['active'] else 'inactive (dead)'}")
                continue
            err = self._need_root("systemctl")
            if err:
                return f"Failed to {verb} {u}.service: Interactive authentication required.", False
            if verb in ("start", "restart", "reload"):
                svc["active"] = True
            elif verb == "stop":
                svc["active"] = False
            elif verb == "enable":
                svc["enabled"] = True
                svc["active"] = svc["active"] or now
                out.append(f"Created symlink /etc/systemd/system/multi-user.target.wants/{u}.service.")
            elif verb == "disable":
                svc["enabled"] = False
                svc["active"] = svc["active"] and not now
        return "\n".join(out), True

    def cmd_service(self, a):
        if len(a) < 2:
            return "Usage: service NAME start|stop|restart|status", False
        return self.cmd_systemctl([a[1], a[0]])

    # -- docker and kubernetes (Docker & K8s lab only) -------------------------------------------
    def _k8s_lab(self, name: str) -> Optional[str]:
        if self.m is None or self.m.kind != "docker_k8s":
            return f"{name}: command not found (Docker and Kubernetes are in the Docker & K8s lab)"
        return None

    def cmd_docker(self, a):
        return (self._k8s_lab("docker"), False) if self._k8s_lab("docker") else k8s.docker(self, self.m.cluster, a)

    def cmd_kubectl(self, a):
        return (self._k8s_lab("kubectl"), False) if self._k8s_lab("kubectl") else k8s.kubectl(self, self.m.cluster, a)

    def cmd_k(self, a):
        return self.cmd_kubectl(a)

    def cmd_kind(self, a):
        return (self._k8s_lab("kind"), False) if self._k8s_lab("kind") else k8s.kind_cmd(a)

    def cmd_helm(self, a):
        return (self._k8s_lab("helm"), False) if self._k8s_lab("helm") else k8s.helm(a)

    # -- home files: owners are not modelled in the home folder ----------------------------------
    def cmd_chown(self, a):
        args = [x for x in a if not x.startswith("-")]
        if len(args) < 2:
            return "chown: missing operand", False
        owner, _, group = args[0].partition(":")
        if owner and not self._known_user(owner):
            return f"chown: invalid user: '{args[0]}'", False
        if group and not self._known_group(group):
            return f"chown: invalid group: '{args[0]}'", False
        for p in args[1:]:
            rel = self.resolve(p)
            if rel is None or not (self.is_file(rel) or self.is_dir(rel)):
                return f"chown: cannot access '{p}': No such file or directory", False
        return "", True

    def cmd_chgrp(self, a):
        args = [x for x in a if not x.startswith("-")]
        return self.cmd_chown([":" + args[0]] + args[1:]) if len(args) >= 2 else ("chgrp: missing operand", False)

    # -- folders outside the home folder -------------------------------------------------------
    def _root_cmd(self, name: str, a: List[str]) -> Tuple[str, bool]:
        root = self.sysstate["root"]
        flags = [x for x in a if x.startswith("-")]
        paths = [x for x in a if not x.startswith("-")]

        def parent_ok(path: str) -> Tuple[Optional[Dict], str]:
            parent = posixpath.dirname(path)
            return root.get(parent), parent

        if name in ("cat", "stat", "ls"):
            out = []
            for p in paths:
                ap = self._abs(p)
                if name == "cat" and ap == "/etc/passwd":
                    out.append("\n".join([f"root:x:0:0:root:/root:/bin/bash", f"{self.user}:x:1000:1000::/home/{self.user}:/bin/bash"]
                                         + [f"{u}:x:{v['uid']}:{v['uid']}::{v['home']}:{v['shell']}" for u, v in self.sysstate["users"].items()]))
                    continue
                if name == "cat" and ap == "/etc/group":
                    out.append("\n".join(f"{g}:x:{self._gid(g)}:{','.join(m)}" for g, m in self.sysstate["groups"].items()) or "root:x:0:")
                    continue
                e = root.get(ap)
                if e is None:
                    return f"{name}: cannot access '{p}': No such file or directory", False
                readable = self.as_root or e["owner"] == self.user or e["mode"] & 0o004
                if name == "cat" and not readable:
                    return f"cat: {p}: Permission denied", False
                if name == "cat":
                    if e["type"] == "dir":
                        return f"cat: {p}: Is a directory", False
                    out.append(e["content"].rstrip("\n"))
                elif name == "stat":
                    out.append(f"  File: {ap}\nAccess: ({e['mode'] & 0o7777:04o}/{mode_string(e)})  Uid: ({e['owner']})   Gid: ({e['group']})")
                elif e["type"] == "file" or "-d" in "".join(flags) or "-ld" in flags:
                    out.append(f"{mode_string(e)} 1 {e['owner']} {e['group']} {len(e['content'])} {ap}" if "l" in "".join(flags) else ap)
                else:
                    kids = sorted(k for k in root if posixpath.dirname(k) == ap and k != ap)
                    if "l" in "".join(flags):
                        out.append("\n".join(f"{mode_string(root[k])} 1 {root[k]['owner']} {root[k]['group']} {posixpath.basename(k)}" for k in kids))
                    else:
                        out.append("  ".join(posixpath.basename(k) for k in kids))
            return "\n".join(x for x in out if x), True

        if name in ("mkdir", "touch"):
            for p in paths:
                ap = self._abs(p)
                if ap in root:
                    if name == "mkdir" and "-p" not in flags:
                        return f"mkdir: cannot create directory '{p}': File exists", False
                    continue
                todo = [ap]
                if "-p" in flags and name == "mkdir":
                    cur = posixpath.dirname(ap)
                    while cur not in root:
                        todo.insert(0, cur)
                        cur = posixpath.dirname(cur)
                for path in todo:
                    parent, pp = parent_ok(path)
                    if parent is None:
                        return f"{name}: cannot {'create directory' if name == 'mkdir' else 'touch'} '{p}': No such file or directory", False
                    if not self._can_write(parent, pp):
                        return f"{name}: cannot {'create directory' if name == 'mkdir' else 'touch'} '{p}': Permission denied", False
                    root[path] = {"type": "dir" if name == "mkdir" else "file", "mode": 0o755 if name == "mkdir" else 0o644,
                                  "owner": self._who(), "group": self._who(), "content": ""}
            return "", True

        if name in ("chmod", "chown", "chgrp"):
            if len(paths) < 2:
                return f"{name}: missing operand", False
            spec, targets = paths[0], paths[1:]
            for p in targets:
                ap = self._abs(p)
                e = root.get(ap)
                if e is None:
                    return f"{name}: cannot access '{p}': No such file or directory", False
                if not self.as_root and (name != "chmod" or e["owner"] != self.user):
                    return f"{name}: changing {'permissions' if name == 'chmod' else 'ownership'} of '{p}': Operation not permitted", False
                if name == "chmod":
                    from services.lab_agent_fake.shell import apply_mode
                    new = apply_mode(e["mode"], spec)
                    if new is None:
                        return f"chmod: invalid mode: '{spec}'", False
                    e["mode"] = new
                else:
                    owner, _, group = (spec.partition(":") if name == "chown" else ("", ":", spec))
                    if owner and not self._known_user(owner):
                        return f"chown: invalid user: '{spec}'", False
                    if group and not self._known_group(group):
                        return f"{name}: invalid group: '{spec}'", False
                    e["owner"], e["group"] = owner or e["owner"], group or e["group"]
            return "", True

        if name in ("rm", "rmdir"):
            recursive = any("r" in f.lower() for f in flags)
            for p in paths:
                ap = self._abs(p)
                e = root.get(ap)
                if e is None:
                    return f"{name}: cannot remove '{p}': No such file or directory", False
                parent, pp = parent_ok(ap)
                if ap in ("/", "/etc", "/srv", "/opt", "/tmp", "/var", "/home", "/root") or not self._can_write(parent or {}, pp):
                    return f"{name}: cannot remove '{p}': Permission denied", False
                kids = [k for k in root if k.startswith(ap + "/")]
                if e["type"] == "dir" and kids and not recursive:
                    return f"{name}: cannot remove '{p}': Is a directory" if name == "rm" else f"rmdir: failed to remove '{p}': Directory not empty", False
                if e["type"] == "dir" and name == "rm" and not recursive:
                    return f"rm: cannot remove '{p}': Is a directory", False
                for k in kids + [ap]:
                    root.pop(k, None)
            return "", True
        return f"{name}: not supported outside your home folder", False


def service_ports(system: Dict) -> Dict[int, str]:
    return {port: f"service {name}" for name, port in SERVICE_PORTS.items() if (system["services"].get(name) or {}).get("active")}
