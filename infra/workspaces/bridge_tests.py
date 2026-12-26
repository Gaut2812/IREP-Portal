"""File operations of the lab worker (VL-001). Linux only, needs no Docker of its own:

    docker run --rm --network none -v "$PWD/infra/workspaces:/t:ro" --entrypoint python irep-project-python:2 /t/bridge_tests.py
"""
import asyncio
import base64
import errno
import os
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent / "bridge"))
import worker  # noqa: E402


def ask(op, **args):
    return asyncio.run(worker.ops[op](**args))


class Files(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = worker.ROOT = Path(self.temp.name)
        self.addCleanup(self.temp.cleanup)

    def refused(self, code, op, **args):
        with self.assertRaises(worker.Problem) as c:
            ask(op, **args)
        self.assertEqual(c.exception.code, code)
        return str(c.exception)

    def test_new_file_keeps_an_existing_one(self):
        (self.root / "logo.txt").write_text("my logo")
        for op in ("fs.create", "fs.write"):
            self.assertEqual(self.refused("exists", op, path="logo.txt", text=""), "A file with this name already exists")
        self.assertEqual((self.root / "logo.txt").read_text(), "my logo")

    def test_new_file_does_not_follow_a_dangling_link(self):
        (self.root / "link").symlink_to("target")
        self.refused("exists", "fs.create", path="link", text="x")
        self.assertFalse((self.root / "target").exists())

    def test_two_requests_at_once_make_one_file(self):
        file = self.root / "a.txt"

        def make(n):
            try:
                worker.create(file, str(n).encode() * 5000)
                return n
            except worker.Problem:
                return None
        for _ in range(30):
            with ThreadPoolExecutor(16) as pool:
                won = [n for n in pool.map(make, range(16)) if n is not None]
            self.assertEqual(len(won), 1)
            self.assertEqual(file.read_text(), str(won[0]) * 5000)
            file.unlink()

    def test_save_finds_a_change_by_someone_else(self):
        first = ask("fs.create", path="a.txt", text="one")["version"]
        self.assertEqual(ask("fs.read", path="a.txt")["version"], first)
        second = ask("fs.write", path="a.txt", text="two", expected=first)["version"]
        self.refused("changed", "fs.write", path="a.txt", text="three", expected=first)
        self.assertEqual((self.root / "a.txt").read_text(), "two")
        ask("fs.write", path="a.txt", text="3", expected=second)
        self.assertEqual((self.root / "a.txt").read_text(), "3")
        (self.root / "a.txt").unlink()
        self.refused("gone", "fs.write", path="a.txt", text="four", expected=second)

    def test_two_saves_at_once_lose_nothing_unnoticed(self):
        file = self.root / "a.txt"
        file.write_text("start")
        old = worker.version(b"start")

        def save(n):
            try:
                return worker.put(file, f"text {n}".encode(), old) and n
            except worker.Problem as exc:
                self.assertEqual(exc.code, "changed")
        with ThreadPoolExecutor(16) as pool:
            won = [n for n in pool.map(save, range(16)) if n is not None]
        self.assertEqual(len(won), 1)
        self.assertEqual(file.read_text(), f"text {won[0]}")

    def test_replace_only_when_asked(self):
        (self.root / "a.txt").write_text("a long old text")
        os.chmod(self.root / "a.txt", 0o640)
        ask("fs.write", path="a.txt", text="new", overwrite=True)
        self.assertEqual((self.root / "a.txt").read_text(), "new")
        self.assertEqual((self.root / "a.txt").stat().st_mode & 0o777, 0o640)

    def test_full_disk_keeps_the_old_text(self):
        file = self.root / "a.txt"
        file.write_text("old text")
        real = os.fdopen

        def broken(fd, mode):
            f, write, calls = real(fd, mode), None, []
            proxy = mock.MagicMock(wraps=f)
            proxy.__enter__.return_value = proxy
            proxy.__exit__.side_effect = lambda *a: f.close()
            proxy.fileno.side_effect = f.fileno

            def once(data):
                calls.append(1)
                if len(calls) == 1:
                    f.write(data[:3])
                    raise OSError(errno.ENOSPC, "No space left on device")
                return f.write(data)
            proxy.write.side_effect = once
            return proxy
        with mock.patch.object(worker.os, "fdopen", broken), self.assertRaises(OSError):
            worker.put(file, b"new text that does not fit", worker.version(b"old text"))
        self.assertEqual(file.read_text(), "old text")

    def test_rename_and_copy_do_not_replace(self):
        for name in ("a", "b"):
            (self.root / name).write_text(name)
        (self.root / "d").mkdir()
        (self.root / "d/x").write_text("x")
        for op in ("fs.move", "fs.copy"):
            self.assertEqual(self.refused("exists", op, path="a", to="b"), worker.EXISTS)
            self.assertIn("folder", self.refused("exists", op, path="a", to="d"))
            self.refused("exists", op, path="d", to="b")
        self.assertEqual([(self.root / n).read_text() for n in ("a", "b", "d/x")], ["a", "b", "x"])
        ask("fs.copy", path="d", to="e/f")
        self.assertEqual((self.root / "e/f/x").read_text(), "x")
        self.refused(None, "fs.copy", path="d", to="d/inside")
        ask("fs.move", path="a", to="d/a")
        self.assertEqual((self.root / "d/a").read_text(), "a")

    def test_folder_does_not_replace_a_file(self):
        (self.root / "a").write_text("a")
        self.refused("exists", "fs.mkdir", path="a")
        ask("fs.mkdir", path="b/c")
        self.refused("exists", "fs.mkdir", path="b/c")

    def send(self, path, key, *parts):
        at = 0
        for p in parts:
            ask("fs.part", path=path, key=key, at=at, binary=base64.b64encode(p).decode())
            at += len(p)

    def test_upload_appears_complete_and_replaces_nothing(self):
        (self.root / "data.csv").write_text("mine")
        self.assertEqual(ask("fs.exists", paths=["data.csv", "other"]), ["data.csv"])
        self.send("data.csv", "a" * 16, b"part one,", b"part two")
        self.assertEqual([r["name"] for r in ask("fs.list")], ["data.csv"])
        self.assertEqual([r["name"] for r in ask("fs.find")], ["data.csv"])
        self.refused("exists", "fs.publish", path="data.csv", key="a" * 16)
        self.assertEqual((self.root / "data.csv").read_text(), "mine")
        ask("fs.publish", path="data.csv", key="a" * 16, overwrite=True)
        self.assertEqual((self.root / "data.csv").read_text(), "part one,part two")
        self.send("new.csv", "b" * 16, b"")
        ask("fs.publish", path="new.csv", key="b" * 16)
        self.assertEqual(sorted(os.listdir(self.root)), ["data.csv", "new.csv"])

    def test_upload_with_a_gap_or_a_bad_key_is_refused(self):
        self.send("a", "a" * 16, b"123")
        self.refused(None, "fs.part", path="a", key="a" * 16, at=9, binary="")
        self.refused(None, "fs.part", path="a", key="../../x", at=0, binary="")
        ask("fs.discard", path="a", key="a" * 16)
        self.assertEqual(os.listdir(self.root), [])


if __name__ == "__main__":
    unittest.main()
