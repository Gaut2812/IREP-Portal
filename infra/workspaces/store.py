"""Volume adapter. Never unpack student archives on the manager filesystem."""
import base64
import hashlib
import io
import json
import tarfile
import time

from docker.errors import NotFound
from docker.types import LogConfig

LIMIT = 24 * 1024 * 1024
EXCLUDE = {".git", ".venv", ".next", "node_modules", "__pycache__", ".ipynb_checkpoints", ".terraform", ".irep"}
ZIP = """
import json, os, sys, zipfile
skip = set(json.loads(sys.argv[1]))
with zipfile.ZipFile(sys.stdout.buffer, "w", zipfile.ZIP_DEFLATED, strict_timestamps=False) as z:
    for base, folders, files in os.walk("/workspace"):
        folders[:] = sorted(f for f in folders if f not in skip and not os.path.islink(os.path.join(base, f)))
        for name in sorted(files) + ([""] if not files and not folders else []):
            path = os.path.join(base, name)
            if not name or os.path.isfile(path) and not os.path.islink(path):
                z.write(path, os.path.relpath(path, "/workspace") + ("" if name else "/"))
"""


def archive(files):
    stream = io.BytesIO()
    paths = set()
    folders = set()
    with tarfile.open(fileobj=stream, mode="w") as tar:
        for row in files:
            path = row["path"]
            if (not path or len(path) > 240 or "\\" in path or "\0" in path or
                    set(path.split("/")) & {"", ".", ".."} or path in paths):
                raise ValueError("Invalid starter path")
            paths.add(path)
            parts = path.split("/")
            for length in range(1, len(parts)):
                parent = "/".join(parts[:length])
                if parent in folders:
                    continue
                if parent in paths:
                    raise ValueError("Starter file blocks a directory")
                folder = tarfile.TarInfo(parent)
                folder.uid = folder.gid = 1000
                folder.mtime = int(time.time())
                folder.type, folder.mode = tarfile.DIRTYPE, 0o755
                tar.addfile(folder)
                folders.add(parent)
            if path in folders:
                if row.get("folder"):
                    continue
                raise ValueError("Starter file blocks a directory")
            if row.get("folder"):
                folders.add(path)
            data = base64.b64decode(row["binary"], validate=True) if row.get("binary") else row["text"].encode()
            info = tarfile.TarInfo(path)
            info.mtime = int(time.time())
            info.uid = info.gid = 1000
            if row.get("folder"):
                info.type, info.mode = tarfile.DIRTYPE, 0o755
            else:
                info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
            if stream.tell() > LIMIT:
                raise ValueError("Starter exceeds the 24 MiB local transfer limit")
    return stream.getvalue()


class ProjectStorageService:
    def __init__(self, docker, owner, project):
        self.client = docker
        digest = hashlib.sha256((owner + ":" + project).encode()).hexdigest()
        self.name = "irep-data-" + digest
        self.home = "irep-home-" + digest  # Shell history, caches and editor state, apart from project files.

    def existing(self):
        try:
            return self.client.volumes.get(self.name)
        except NotFound:
            return None

    def seed(self, container, files):
        if not container.put_archive("/workspace", archive(files)):
            raise ValueError("Could not initialize project files")

    def helper(self, command):
        """Stream one command's output from an offline container that can only read this volume."""
        box = self.client.containers.create(
            "irep-project-python:2", command=command, network_mode="none", read_only=True,
            cap_drop=["ALL"], security_opt=["no-new-privileges"], user="1000:1000", labels={"irep.managed": "local"},
            mem_limit="512m", pids_limit=64, log_config=LogConfig(type="none"),
            volumes={self.name: {"bind": "/workspace", "mode": "ro"}})
        try:
            stream = box.attach(stdout=True, stderr=False, stream=True)
            box.start()
            yield from stream
            if box.wait(timeout=60)["StatusCode"]:
                raise RuntimeError("Volume helper failed")
        finally:
            box.remove(force=True)

    def export(self):
        """The whole project as a ZIP stream. Installed packages are left out."""
        if not self.existing():
            raise ValueError("Project volume missing")
        return self.helper(["/usr/local/bin/python", "-I", "-c", ZIP, json.dumps(sorted(EXCLUDE))])

    def snapshot(self):
        if not self.existing():
            return {"files": None}
        raw = io.BytesIO()
        for chunk in self.helper(["sh", "-c", 'tar "$@"; [ $? -le 1 ]', "tar",  # 1 means a file changed while reading.
                                  "-cf", "-", *["--exclude=" + name for name in sorted(EXCLUDE)], "."]):
            raw.write(chunk)
            if raw.tell() > LIMIT:
                raise ValueError("Project exceeds the 24 MiB snapshot limit. Use Download ZIP for large files.")
        raw.seek(0)
        rows = []
        with tarfile.open(fileobj=raw, mode="r:") as tar:
            for item in tar:
                parts = item.name.split("/")[1:]
                if not parts or set(parts) & EXCLUDE or not (item.isfile() or item.isdir()):
                    continue
                if len(rows) >= 250 or item.size > LIMIT or item.sparse:
                    raise ValueError("Snapshot too large. Reduce the project to 250 entries.")
                row = dict(path="/".join(parts), text="")
                if item.isdir():
                    row["folder"] = True
                else:
                    data = tar.extractfile(item).read()
                    try:
                        value = data.decode()
                        if "\0" in value or len(data) > 2 * 1024 * 1024:
                            raise ValueError()
                        row["text"] = value
                    except ValueError:
                        row["binary"] = base64.b64encode(data).decode()
                rows.append(row)
        return {"files": rows}
