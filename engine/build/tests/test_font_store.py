"""tools/font-store.py release-pack, release-unpack and fetch on a small fake store (public
open-source spec 2.5, D6).

Each test works in a temporary folder. fetch reads the release from a file:// folder, so no test
reaches the network.
"""

import hashlib
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
SCRIPT = REPO / "tools" / "font-store.py"
PART_BYTES = 4096
COMMIT_ENV = {"GIT_AUTHOR_NAME": "test", "GIT_AUTHOR_EMAIL": "test@example.invalid",
              "GIT_COMMITTER_NAME": "test", "GIT_COMMITTER_EMAIL": "test@example.invalid"}


def run(*args, cwd=None):
    env = {k: v for k, v in os.environ.items() if k != "ANTIDETECT_ENGINE_REPO" and not k.startswith("GIT_")}
    return subprocess.run(["python3", str(SCRIPT), *map(str, args)], cwd=cwd, env={**env, **COMMIT_ENV},
                          capture_output=True, text=True, check=False)


def make_store(root):
    """Two OS keys. windows-10 hardlinks the font of windows-11, as unpack writes a store."""
    store = root / "store"
    (store / "windows-11").mkdir(parents=True)
    (store / "windows-10").mkdir()
    font = store / "windows-11" / "arial.ttf"
    font.write_bytes(os.urandom(3 * PART_BYTES + 100))
    os.link(font, store / "windows-10" / "arial.ttf")
    for key in ("windows-11", "windows-10"):
        (store / key / "manifest.json").write_text(f'{{"osKey": "{key}", "files": []}}\n')
    (store / "ubuntu-24.04").mkdir()
    (store / "ubuntu-24.04" / "manifest.json").write_text('{"osKey": "ubuntu-24.04", "files": []}\n')
    (store / "ubuntu-24.04" / "DejaVuSans.ttf").write_bytes(b"dejavu" * 50)
    return store


def tree(folder):
    return {p.relative_to(folder).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(folder.rglob("*")) if p.is_file()}


class ReleasePackTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.store = make_store(self.root)

    def tearDown(self):
        self._tmp.cleanup()

    def pack(self, out, name="fonts-abc"):
        done = run("release-pack", self.store, out, "--name", name, "--part-bytes", PART_BYTES)
        self.assertEqual(done.returncode, 0, done.stderr)
        return out

    def test_round_trip_keeps_every_file_and_the_hardlink(self):
        out = self.pack(self.root / "parts")
        parts = sorted(p.name for p in out.glob("fonts-abc.tar.gz.part*"))
        self.assertGreater(len(parts), 1)
        self.assertTrue(all(p.stat().st_size <= PART_BYTES for p in out.glob("fonts-abc.tar.gz.part*")))
        sums = (out / "SHA256SUMS").read_text().splitlines()
        self.assertEqual(sorted(line.split("  ")[1] for line in sums), sorted([*parts, "fonts-abc.json"]))
        subprocess.run(["sha256sum", "-c", "--quiet", "SHA256SUMS"], cwd=out, check=True)

        target = self.root / "unpacked"
        done = run("release-unpack", out, target, "--name", "fonts-abc")
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(tree(target), tree(self.store))
        self.assertEqual((target / "windows-10" / "arial.ttf").stat().st_ino,
                         (target / "windows-11" / "arial.ttf").stat().st_ino)

    def test_release_manifests_name_no_source_machine(self):
        manifest = self.store / "ubuntu-24.04" / "manifest.json"
        manifest.write_text('{"osKey": "ubuntu-24.04", "sourceHost": "build-7", '
                            '"sourceOsVersion": "Example Linux 3, Ubuntu noble base", '
                            '"phoneFiles": [{"file": "a.ttf", "source": "Phone X build 42"}], "files": []}\n')
        windows = self.store / "windows-11" / "manifest.json"
        windows.write_text('{"osKey": "windows-11", "sourceOsVersion": "Windows Version 10.0.26200", "files": []}\n')
        out = self.pack(self.root / "parts")
        target = self.root / "unpacked"
        done = run("release-unpack", out, target, "--name", "fonts-abc")
        self.assertEqual(done.returncode, 0, done.stderr)
        shipped = json.loads((target / "ubuntu-24.04" / "manifest.json").read_text())
        self.assertEqual(shipped["sourceHost"], "source-host")
        self.assertEqual(shipped["phoneFiles"], [{"file": "a.ttf", "source": "a source device"}])
        self.assertEqual(shipped["osKey"], "ubuntu-24.04")
        self.assertEqual(shipped["sourceOsVersion"], "Ubuntu noble base")
        windows = json.loads((target / "windows-11" / "manifest.json").read_text())
        self.assertEqual(windows["sourceOsVersion"], "Windows Version 10.0.26200")

    def test_the_same_store_gives_the_same_bytes(self):
        first = self.pack(self.root / "first")
        second = self.pack(self.root / "second")
        self.assertEqual((first / "SHA256SUMS").read_text(), (second / "SHA256SUMS").read_text())

    def test_pack_refuses_a_folder_that_holds_parts(self):
        out = self.pack(self.root / "parts")
        done = run("release-pack", self.store, out, "--name", "fonts-abc", "--part-bytes", PART_BYTES)
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("use an empty folder", done.stderr)

    def test_unpack_refuses_a_changed_part(self):
        out = self.pack(self.root / "parts")
        part = out / "fonts-abc.tar.gz.part01"
        part.write_bytes(b"x" + part.read_bytes()[1:])
        done = run("release-unpack", out, self.root / "unpacked", "--name", "fonts-abc")
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("fonts-abc.tar.gz.part01 has sha256", done.stderr)
        self.assertFalse((self.root / "unpacked").exists())

    def test_unpack_refuses_a_folder_that_is_not_empty(self):
        out = self.pack(self.root / "parts")
        target = self.root / "unpacked"
        target.mkdir()
        (target / "stray").write_text("x")
        done = run("release-unpack", out, target, "--name", "fonts-abc")
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("is not empty", done.stderr)


class FetchTest(unittest.TestCase):
    """fetch takes the release fonts-<commit>, else the commit of the git branch."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.store = make_store(self.root)
        self.repo = self.root / "repo"
        self.repo.mkdir()
        subprocess.run(["git", "init", "-q", str(self.repo)], check=True)
        subprocess.run(["git", "-C", str(self.repo), "config", "commit.gpgsign", "false"], check=True)
        done = run("pack", self.store, cwd=self.repo)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.commit = done.stdout.split()[-1]
        self.releases = self.root / "releases"

    def tearDown(self):
        self._tmp.cleanup()

    def fetch(self, target):
        return run("fetch", self.commit, target, "--base-url", self.releases.as_uri(), cwd=self.repo)

    def test_fetch_downloads_and_unpacks_the_release(self):
        tag = f"fonts-{self.commit}"
        done = run("release-pack", self.store, self.releases / tag, "--name", tag, "--part-bytes", PART_BYTES)
        self.assertEqual(done.returncode, 0, done.stderr)
        target = self.root / "fonts"
        done = self.fetch(target)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn(f"downloaded the release {tag}", done.stdout)
        self.assertEqual(tree(target), tree(self.store))
        self.assertEqual([p.name for p in self.root.iterdir() if p.name.startswith(".font-parts-")], [])

    def test_fetch_unpacks_the_git_commit_when_the_release_is_absent(self):
        target = self.root / "fonts"
        done = self.fetch(target)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertIn(f"cannot download the release fonts-{self.commit}", done.stderr)
        self.assertIn(f"unpacked {self.commit}", done.stdout)
        self.assertEqual(tree(target), tree(self.store))

    def test_fetch_stops_on_a_changed_part(self):
        tag = f"fonts-{self.commit}"
        run("release-pack", self.store, self.releases / tag, "--name", tag, "--part-bytes", PART_BYTES)
        part = self.releases / tag / f"{tag}.tar.gz.part00"
        part.write_bytes(b"x" + part.read_bytes()[1:])
        done = self.fetch(self.root / "fonts")
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("has sha256", done.stderr)
        self.assertNotIn("unpacked", done.stdout)


if __name__ == "__main__":
    unittest.main()
