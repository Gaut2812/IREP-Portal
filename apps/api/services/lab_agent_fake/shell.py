"""The fake agent's terminal (labs plan M3): a line-editing shell over the mock machine's home folder.

Development and tests only, like the rest of the fake agent. It understands a small subset of bash
(help lists it) and never runs a real command. The browser's xterm sends keystrokes; this echoes them,
edits the line (Backspace, Ctrl+C, Ctrl+U, Ctrl+L) and runs it on Enter. Paths are inside the home
folder only; anything else is refused the way a sandboxed shell would.
"""
import posixpath
import shlex
from typing import Callable, Dict, List, Optional, Tuple

from services.lab_agent_fake.system import SystemCommands

CRLF = "\r\n"
GREEN, BLUE, RESET = "\x1b[1;32m", "\x1b[1;34m", "\x1b[0m"

HELP = """Commands in this practice terminal:
  Files     ls [-a|-l] cd pwd cat echo [> >>] mkdir [-p] touch rm [-r] chmod chown chgrp stat
  System    sudo useradd adduser groupadd usermod -aG gpasswd userdel id groups getent passwd
            apt install systemctl start|stop|enable|status service whoami hostname uname date
  Docker & Kubernetes lab
            docker pull|images|build|run|ps|logs|stop|rm   kubectl get|describe|create|apply -f|
            scale|expose|set image|patch|logs|delete|rollout status   kind get clusters   helm list
  Also      history clear help
Chain commands with ; or &&. Edit files in the Files panel. Your home folder is kept between practice sessions."""


class Shell(SystemCommands):
    """One terminal: its own line buffer, working folder and history, on a shared home (path -> text)."""

    def __init__(self, home: Dict[str, str], user: str, host: str, banner: str,
                 mtimes: Optional[Dict[str, str]] = None, clock: Optional[Callable[[], str]] = None,
                 modes: Optional[Dict[str, int]] = None, machine=None):
        self.home, self.user, self.host, self.banner = home, user, host, banner
        self.mtimes = mtimes if mtimes is not None else {}     # the machine's mtimes: writes here show in /changes
        self.clock = clock or (lambda: "")
        self.modes = modes if modes is not None else {}        # path -> permission bits (chmod); default 644 / 755
        self.m = machine                                         # system and cluster state (system.py, cluster.py)
        self.as_root = False
        self.cwd = ""                      # relative to the home folder
        self.line = ""
        self.history: List[str] = []

    # -- screen ---------------------------------------------------------------------------
    def prompt(self) -> str:
        where = "~" + ("/" + self.cwd if self.cwd else "")
        return f"{GREEN}{self.user}@{self.host}{RESET}:{BLUE}{where}{RESET}$ "

    def welcome(self) -> str:
        return self.banner + CRLF + CRLF + "Type help to see the commands this practice terminal understands." + CRLF + CRLF + self.prompt()

    def input(self, data: str) -> str:
        """Keystrokes in, what the terminal should print out."""
        out = []
        for ch in data:
            if ch in ("\r", "\n"):
                cmd, self.line = self.line, ""
                out.append(CRLF)
                result = self.run(cmd)
                if result == "\x1b[2J\x1b[H":
                    out.append(result)
                elif result:
                    out.append(result.replace("\n", CRLF) + CRLF)
                out.append(self.prompt())
            elif ch in ("\x7f", "\b"):
                if self.line:
                    self.line = self.line[:-1]
                    out.append("\b \b")
            elif ch == "\x03":                      # Ctrl+C
                self.line = ""
                out.append("^C" + CRLF + self.prompt())
            elif ch == "\x15":                      # Ctrl+U
                out.append("\b \b" * len(self.line))
                self.line = ""
            elif ch == "\x0c":                      # Ctrl+L
                out.append("\x1b[2J\x1b[H" + self.prompt() + self.line)
            elif ch == "\x1b" or ord(ch) < 32:
                continue                            # arrows and other controls: not supported
            else:
                self.line += ch
                out.append(ch)
        return "".join(out)

    # -- paths ----------------------------------------------------------------------------
    def resolve(self, path: str) -> Optional[str]:
        """A home-relative path, or None when it leaves the home folder."""
        p = path.strip()
        if p in ("", "~"):
            return ""
        home = f"/home/{self.user}"
        if p == home or p.startswith(home + "/"):
            p = "~" + p[len(home):]
            if p == "~":
                return ""
        if p.startswith("~/"):
            base, p = "", p[2:]
        elif p.startswith("/"):
            return None
        else:
            base = self.cwd
        parts = [x for x in base.split("/") if x]
        for seg in p.split("/"):
            if seg in ("", "."):
                continue
            if seg == "..":
                if not parts:
                    return None
                parts.pop()
            else:
                parts.append(seg)
        return "/".join(parts)

    def is_dir(self, rel: str) -> bool:
        return rel == "" or any(k.startswith(rel + "/") for k in self.home)

    def is_file(self, rel: str) -> bool:
        return rel in self.home

    def children(self, rel: str) -> List[Tuple[str, bool]]:
        prefix = rel + "/" if rel else ""
        seen: Dict[str, bool] = {}
        for k in self.home:
            if k.startswith(prefix):
                head, _, tail = k[len(prefix):].partition("/")
                if head and head != ".keep":
                    seen[head] = seen.get(head, False) or bool(tail)
        return sorted(seen.items())

    # -- commands -------------------------------------------------------------------------
    def run(self, line: str) -> str:
        line = line.strip()
        if not line:
            return ""
        self.history.append(line)
        outputs = []
        for part, op in _split(line):
            out, ok = self.one(part)
            if out:
                outputs.append(out)
            if op == "&&" and not ok:
                break
        return "\n".join(outputs)

    def one(self, cmd: str) -> Tuple[str, bool]:
        redirect = None
        for op in (">>", ">"):
            if op in cmd:
                cmd, _, target = cmd.partition(op)
                redirect = (op, target.strip())
                break
        try:
            argv = shlex.split(cmd)
        except ValueError:
            return "bash: syntax error: unmatched quote", False
        if not argv:
            return "", True
        out, ok = self._call(argv)
        if redirect and ok:
            rel = self.resolve(redirect[1])
            if rel is None or not rel:
                return f"bash: {redirect[1]}: Permission denied", False
            if self.is_dir(rel) and not self.is_file(rel):
                return f"bash: {redirect[1]}: Is a directory", False
            text = out + "\n" if out else ""
            self.home[rel] = (self.home.get(rel, "") + text) if redirect[0] == ">>" else text
            self._touched(rel)
            return "", True
        return out, ok

    def cmd_help(self, _a):
        return HELP, True

    def cmd_pwd(self, _a):
        return "/home/" + self.user + ("/" + self.cwd if self.cwd else ""), True

    def cmd_whoami(self, _a):
        return self._who(), True

    def cmd_hostname(self, _a):
        return self.host, True

    def cmd_uname(self, a):
        return ("Linux " + self.host + " 6.8.0-irep x86_64 GNU/Linux") if "-a" in a else "Linux", True

    def cmd_date(self, _a):
        import datetime
        return datetime.datetime.now().astimezone().strftime("%a %b %d %H:%M:%S %Z %Y"), True

    def cmd_clear(self, _a):
        return "\x1b[2J\x1b[H", True

    def cmd_history(self, _a):
        return "\n".join(f"{i + 1:5}  {h}" for i, h in enumerate(self.history)), True

    def cmd_echo(self, a):
        return " ".join(a), True

    def cmd_cd(self, a):
        target = a[0] if a else "~"
        rel = self.resolve(target)
        if rel is None:
            return f"bash: cd: {target}: Permission denied", False
        if not self.is_dir(rel) or self.is_file(rel):
            return f"bash: cd: {target}: No such file or directory", False
        self.cwd = rel
        return "", True

    def cmd_ls(self, a):
        show_all = any(x.startswith("-") and "a" in x for x in a)
        paths = [x for x in a if not x.startswith("-")] or ["."]
        out = []
        for p in paths:
            rel = self.resolve(p)
            if rel is None:
                return f"ls: cannot open directory '{p}': Permission denied", False
            if self.is_file(rel):
                out.append(posixpath.basename(rel))
                continue
            if not self.is_dir(rel):
                return f"ls: cannot access '{p}': No such file or directory", False
            names = [(BLUE + n + RESET) if d else n for n, d in self.children(rel) if show_all or not n.startswith(".")]
            out.append("  ".join(names))
        return "\n".join(x for x in out if x), True

    def cmd_cat(self, a):
        if not a:
            return "cat: missing file operand", False
        out = []
        for p in a:
            rel = self.resolve(p)
            if rel is None:
                return f"cat: {p}: Permission denied", False
            if not self.is_file(rel):
                return f"cat: {p}: {'Is a directory' if self.is_dir(rel) else 'No such file or directory'}", False
            out.append(self.home[rel].rstrip("\n"))
        return "\n".join(out), True

    def cmd_mkdir(self, a):
        parents = "-p" in a
        for p in [x for x in a if not x.startswith("-")]:
            rel = self.resolve(p)
            if rel is None or not rel:
                return f"mkdir: cannot create directory '{p}': Permission denied", False
            if self.is_dir(rel) or self.is_file(rel):
                if parents:
                    continue
                return f"mkdir: cannot create directory '{p}': File exists", False
            parent = posixpath.dirname(rel)
            if parent and not self.is_dir(parent) and not parents:
                return f"mkdir: cannot create directory '{p}': No such file or directory", False
            self.home[rel + "/.keep"] = ""
            self._touched(rel + "/.keep")
        return "", True

    def cmd_touch(self, a):
        for p in a:
            rel = self.resolve(p)
            if rel is None or not rel:
                return f"touch: cannot touch '{p}': Permission denied", False
            parent = posixpath.dirname(rel)
            if parent and not self.is_dir(parent):
                return f"touch: cannot touch '{p}': No such file or directory", False
            self.home.setdefault(rel, "")
            self._touched(rel)
        return "", True

    def _touched(self, rel: str) -> None:
        self.mtimes[rel] = self.clock()

    def mode_of(self, rel: str) -> int:
        return self.modes.get(rel, 0o644 if self.is_file(rel) else 0o755)

    def cmd_chmod(self, a):
        args = [x for x in a if x not in ("-R", "-v")]
        if len(args) < 2:
            return "chmod: missing operand", False
        spec, paths = args[0], args[1:]
        for p in paths:
            rel = self.resolve(p)
            if rel is None or not rel:
                return f"chmod: changing permissions of '{p}': Operation not permitted", False
            if not (self.is_file(rel) or self.is_dir(rel)):
                return f"chmod: cannot access '{p}': No such file or directory", False
            new = apply_mode(self.mode_of(rel), spec)
            if new is None:
                return f"chmod: invalid mode: '{spec}'", False
            self.modes[rel] = new
        return "", True

    def cmd_rm(self, a):
        recursive = any(x.startswith("-") and "r" in x.lower() for x in a)
        for p in [x for x in a if not x.startswith("-")]:
            rel = self.resolve(p)
            if rel is None or not rel:
                return f"rm: cannot remove '{p}': Permission denied", False
            if self.is_file(rel):
                del self.home[rel]
                self.mtimes.pop(rel, None)
                self.modes.pop(rel, None)
            elif self.is_dir(rel):
                if not recursive:
                    return f"rm: cannot remove '{p}': Is a directory", False
                for k in [k for k in self.home if k.startswith(rel + "/")]:
                    del self.home[k]
                    self.mtimes.pop(k, None)
                if self.cwd == rel or self.cwd.startswith(rel + "/"):
                    self.cwd = posixpath.dirname(rel)
            else:
                return f"rm: cannot remove '{p}': No such file or directory", False
        return "", True


def _split(line: str) -> List[Tuple[str, str]]:
    """'a && b ; c' -> [('a', '&&'), ('b', ';'), ('c', '')]. Quotes are respected."""
    parts, buf, quote, i = [], "", None, 0
    while i < len(line):
        ch = line[i]
        if quote:
            buf += ch
            if ch == quote:
                quote = None
        elif ch in ("'", '"'):
            quote, buf = ch, buf + ch
        elif line.startswith("&&", i):
            parts.append((buf.strip(), "&&"))
            buf, i = "", i + 2
            continue
        elif ch == ";":
            parts.append((buf.strip(), ";"))
            buf = ""
        else:
            buf += ch
        i += 1
    if buf.strip():
        parts.append((buf.strip(), ""))
    return [(p, op) for p, op in parts if p]


def apply_mode(current: int, spec: str) -> Optional[int]:
    """chmod modes: octal ("755", "2770") or symbolic ("+x", "u+x", "go-w", "a=r"). None when invalid."""
    if spec.isdigit():
        return int(spec, 8) if all(c in "01234567" for c in spec) and len(spec) <= 4 else None
    mode = current
    for clause in spec.split(","):
        who, op, perms = "", "", ""
        i = 0
        while i < len(clause) and clause[i] in "ugoa":
            who += clause[i]
            i += 1
        if i >= len(clause) or clause[i] not in "+-=":
            return None
        op, perms = clause[i], clause[i + 1:]
        if any(c not in "rwx" for c in perms):
            return None
        bits = sum({"r": 4, "w": 2, "x": 1}[c] for c in set(perms))
        shifts = [{"u": 6, "g": 3, "o": 0}[w] for w in (who.replace("a", "ugo") or "ugo")]
        for sh in shifts:
            if op == "+":
                mode |= bits << sh
            elif op == "-":
                mode &= ~(bits << sh)
            else:
                mode = (mode & ~(7 << sh)) | (bits << sh)
    return mode
