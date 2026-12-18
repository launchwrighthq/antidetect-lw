"""release_publish.check_publish and publish in a temporary repository (spec 2.6, D7, D8, D10)."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest import mock
from pathlib import Path

BUILD = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BUILD))
import release_publish  # noqa: E402

VERSION = "158.0.8127.36"
GIT_ENV = {"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid", "GIT_COMMITTER_NAME": "t",
           "GIT_COMMITTER_EMAIL": "t@example.invalid", "GIT_CONFIG_GLOBAL": os.devnull,
           "GIT_CONFIG_NOSYSTEM": "1"}


def git(cwd, *args):
    done = subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-C", str(cwd), *args],
                          env={**os.environ, **GIT_ENV}, capture_output=True, text=True, check=True)
    return done.stdout.strip()


class FakeGitHub:
    def __init__(self):
        self.calls = []

    def run_gh(self, args, stdin=None):
        self.calls.append(args)
        return ""


class PublishTest(unittest.TestCase):
    def setUp(self):
        self.work = Path(tempfile.mkdtemp(prefix="release-publish-"))
        self.addCleanup(shutil.rmtree, self.work)
        origin = self.work / "origin.git"
        git(self.work, "init", "-q", "--bare", "-b", "main", str(origin))
        self.repo = self.work / "repo"
        git(self.work, "clone", "-q", str(origin), str(self.repo))
        git(self.repo, "checkout", "-q", "-b", "main")
        self.commit_file("engine/build/CHROMIUM_TAG", VERSION + "\n")
        git(self.repo, "push", "-q", "origin", "main")
        self.landed = git(self.repo, "rev-parse", "HEAD")
        self.assets = self.work / "assets"
        self.assets.mkdir()

    def commit_file(self, rel, text):
        path = self.repo / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        git(self.repo, "add", rel)
        git(self.repo, "commit", "-qm", "change " + rel)

    def write_assets(self, commit, checks, bad_sum=False, targets=("linux-x64",)):
        sums = []
        for target in targets:
            tarball = self.assets / release_publish.tarball_name(VERSION, target)
            tarball.write_bytes(b"engine bytes of " + target.encode())
            digest = hashlib.sha256(tarball.read_bytes()).hexdigest()
            if bad_sum:
                digest = "0" * 64
            sums.append(f"{digest}  {tarball.name}\n")
            (self.assets / release_publish.manifest_name(target)).write_text(json.dumps(
                {"version": VERSION, "target": target, "commit": commit}))
        (self.assets / "SHA256SUMS").write_text("".join(sums))
        (self.assets / "checks-linux-x64.json").write_text(
            "".join(json.dumps({"check": c, "result": r}) + "\n" for c, r in checks.items()))

    def all_pass(self):
        return {check: "pass" for check in release_publish.GATING_CHECKS}

    def refusals(self):
        return release_publish.check_publish(VERSION, str(self.repo), str(self.assets))

    def test_clean_set_with_only_linux_x64_passes(self):
        self.write_assets(self.landed, self.all_pass())
        self.assertEqual(self.refusals(), [])

    def test_unlanded_commit_missing_hardware_and_bad_checksum_give_three_refusals(self):
        self.commit_file("engine/build/integrate.py", "# unlanded hook edit\n")
        unlanded = git(self.repo, "rev-parse", "HEAD")
        checks = self.all_pass()
        del checks["verify-hardware"]
        self.write_assets(unlanded, checks, bad_sum=True)
        found = self.refusals()
        self.assertEqual(len(found), 3, found)
        self.assertIn(f"the built commit {unlanded} is not an ancestor of origin/main", found[0])
        self.assertIn("checks-linux-x64.json lacks the gating check verify-hardware", found[1])
        self.assertIn(release_publish.tarball_name(VERSION, "linux-x64") + " has sha256", found[2])
        self.assertIn("SHA256SUMS says " + "0" * 64, found[2])

    def test_one_failure_in_checks_refuses(self):
        checks = self.all_pass()
        checks["verify-geolocation"] = "fail"
        self.write_assets(self.landed, checks)
        self.assertEqual(self.refusals(), ["the gating check verify-geolocation reports fail"])

    def test_commit_lands_after_a_refusal(self):
        self.commit_file("engine/build/integrate.py", "# hook edit\n")
        branch_head = git(self.repo, "rev-parse", "HEAD")
        self.write_assets(branch_head, self.all_pass())
        self.assertEqual(len(self.refusals()), 1)
        git(self.repo, "push", "-q", "origin", "main")
        self.assertEqual(self.refusals(), [])

    def test_hardware_result_file_on_main_counts(self):
        checks = self.all_pass()
        del checks["verify-hardware"]
        self.write_assets(self.landed, checks)
        results = "engine/build/hardware-probe/results/2000-01-01-windows-" + VERSION + ".txt"
        self.commit_file(results, 'VERDICT\n3 of 3 devices PASS.\nTOTALS {"PASS": 3, "FAIL": 0}\n')
        git(self.repo, "push", "-q", "origin", "main")
        self.assertEqual(self.refusals(), [])
        self.commit_file(results, 'TOTALS {"PASS": 2, "FAIL": 1}\n')
        git(self.repo, "push", "-q", "origin", "main")
        found = self.refusals()
        self.assertEqual(len(found), 1, found)
        self.assertTrue(found[0].startswith("the gating check verify-hardware reports fail"), found)

    def test_other_targets_are_checked_when_present(self):
        self.write_assets(self.landed, self.all_pass(), targets=("linux-x64", "linux-arm64"))
        self.assertEqual(self.refusals(), [])
        (self.assets / release_publish.tarball_name(VERSION, "linux-arm64")).write_bytes(b"changed")
        found = self.refusals()
        self.assertEqual(len(found), 1, found)
        self.assertIn("linux-arm64.tar.gz has sha256", found[0])

    def test_missing_assets_are_named(self):
        found = self.refusals()
        self.assertEqual(found, [
            "engine-linux-x64.json is missing from the draft, so the built commit is unknown",
            "checks-linux-x64.json is missing from the draft",
            "SHA256SUMS is missing from the draft",
        ])

    def test_publish_turns_the_draft_final(self):
        gh = FakeGitHub()
        release_publish.publish(VERSION, gh)
        self.assertEqual(gh.calls, [["release", "edit", "engine-v" + VERSION, "--draft=false"]])


class AttachingGitHub:
    """A gh adapter fake with a release that has one earlier SHA256SUMS line."""

    def __init__(self, commit, sums_text):
        self.commit = commit
        self.sums_text = sums_text
        self.calls = []
        self.created = False

    def run_gh(self, args, stdin=None):
        self.calls.append(args)
        if args[:2] == ["release", "view"]:
            if not self.created:
                raise RuntimeError("release not found")
            return json.dumps({"isDraft": True, "targetCommitish": self.commit,
                               "assets": [{"name": "SHA256SUMS"}]})
        if args[:2] == ["release", "create"]:
            self.created = True
        if args[:2] == ["release", "download"]:
            Path(args[args.index("-D") + 1], "SHA256SUMS").write_text(self.sums_text)
        if args[:2] == ["release", "upload"]:
            self.uploaded = {Path(p).name: Path(p).read_bytes() for p in args[3:-1]}
        return ""


class AttachTest(unittest.TestCase):
    def setUp(self):
        self.work = Path(tempfile.mkdtemp(prefix="release-attach-"))
        self.addCleanup(shutil.rmtree, self.work)
        self.out = self.work / "out"
        (self.out / "obj").mkdir(parents=True)
        (self.out / "obj" / "big.o").write_bytes(b"object")
        (self.out / "chrome").write_bytes(b"binary")
        (self.out / "mksnapshot").write_bytes(b"build tool")
        for name in ("resources.pak", "icudtl.dat", "v8_context_snapshot.bin"):
            (self.out / name).write_bytes(b"data")
        (self.out / "locales").mkdir()
        (self.out / "locales" / "en-US.pak").write_bytes(b"pak")
        (self.out / "locales" / "en-US.pak.info").write_bytes(b"info")
        self.checks = self.work / "checks.json"
        self.checks.write_text(json.dumps({"check": "verify-spoof", "result": "pass"}) + "\n")
        self.staging = self.work / "staging"
        self.staging.mkdir()
        self.schedule = {"stableDate": "2026-11-17", "nextStableDate": "2026-12-08"}
        # The fixture binary is no ELF file, so `true` stands in for the strip tool.
        patcher = mock.patch.object(release_publish.release_files, "strip_tool", return_value="true")
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_attach_creates_the_draft_and_uploads_the_assets(self):
        arm_line = "b" * 64 + "  antidetect-engine-158.0.8127.36-linux-arm64.tar.gz\n"
        old_x64 = "c" * 64 + "  antidetect-engine-158.0.8127.36-linux-x64.tar.gz\n"
        gh = AttachingGitHub("abc123", arm_line + old_x64)
        manifest = release_publish.attach(VERSION, "linux-x64", str(self.out), "chrome", "abc123", self.schedule,
                                          str(self.checks), gh, str(self.staging))
        self.assertEqual(list(manifest), ["version", "major", "target", "binary", "sha256", "commit", "stableDate",
                                          "nextStableDate", "checks"])
        self.assertEqual(manifest["major"], 158)
        self.assertEqual(manifest["sha256"], hashlib.sha256(b"binary").hexdigest())
        self.assertEqual(manifest["checks"]["verify-spoof"], "pass")
        self.assertEqual(manifest["checks"]["verify-hardware"], "pending")
        create = next(c for c in gh.calls if c[:2] == ["release", "create"])
        self.assertIn("--draft", create)
        self.assertEqual(create[create.index("--target") + 1], "abc123")
        tarball = "antidetect-engine-158.0.8127.36-linux-x64.tar.gz"
        self.assertEqual(sorted(gh.uploaded), sorted([tarball, "SHA256SUMS", "engine-linux-x64.json",
                                                      "checks-linux-x64.json"]))
        digest = hashlib.sha256(gh.uploaded[tarball]).hexdigest()
        self.assertEqual(gh.uploaded["SHA256SUMS"].decode(), arm_line + f"{digest}  {tarball}\n")
        self.assertEqual(json.loads(gh.uploaded["engine-linux-x64.json"]), manifest)
        with tarfile.open(self.staging / tarball) as tar:
            names = tar.getnames()
            packed = json.loads(tar.extractfile("./engine.json").read())
        self.assertEqual(packed, manifest)
        self.assertIn("./chrome", names)
        self.assertIn("./locales/en-US.pak", names)
        self.assertFalse([n for n in names if "obj" in n or "mksnapshot" in n or n.endswith(".info")], names)

    def test_attach_of_a_mac_target_packs_only_the_app_bundle(self):
        macos = self.out / "Chromium.app" / "Contents" / "MacOS"
        macos.mkdir(parents=True)
        (macos / "Chromium").write_bytes(b"mac binary")
        (self.out / "Chromium.dSYM").mkdir()
        gh = AttachingGitHub("abc123", "")
        manifest = release_publish.attach(VERSION, "mac-arm64", str(self.out), "Chromium.app/Contents/MacOS/Chromium",
                                          "abc123", self.schedule, None, gh, str(self.staging))
        self.assertEqual(manifest["sha256"], hashlib.sha256(b"mac binary").hexdigest())
        with tarfile.open(self.staging / "antidetect-engine-158.0.8127.36-mac-arm64.tar.gz") as tar:
            names = tar.getnames()
        self.assertIn("./Chromium.app/Contents/MacOS/Chromium", names)
        self.assertIn("./engine.json", names)
        self.assertFalse([n for n in names if "dSYM" in n or "mksnapshot" in n or "obj" in n], names)

    def test_pack_of_a_windows_target_keeps_the_installer_list_and_calls_no_github(self):
        for name in ("chrome.exe", "chrome.dll", "chrome_elf.dll", "158.0.8127.36.manifest", "libEGL.dll",
                     "mksnapshot.exe", "chrome.dll.pdb", "base.dll"):
            (self.out / name).write_bytes(name.encode())
        manifest, files = release_publish.pack(VERSION, "windows-x64", str(self.out), "chrome.exe", "abc123",
                                               self.schedule, None, str(self.staging))
        self.assertEqual(manifest["sha256"], hashlib.sha256(b"chrome.exe").hexdigest())
        tarball = "antidetect-engine-158.0.8127.36-windows-x64.tar.gz"
        self.assertEqual(sorted(Path(f).name for f in files), sorted([tarball, "SHA256SUMS", "engine-windows-x64.json"]))
        with tarfile.open(self.staging / tarball) as tar:
            names = sorted(n[2:] for n in tar.getnames() if n != ".")
        self.assertEqual(names, ["158.0.8127.36.manifest", "chrome.dll", "chrome.exe", "chrome_elf.dll",
                                 "engine.json", "icudtl.dat", "libEGL.dll", "locales", "locales/en-US.pak",
                                 "resources.pak", "v8_context_snapshot.bin"])

    def test_pack_of_a_windows_target_names_a_missing_library(self):
        (self.out / "chrome.exe").write_bytes(b"exe")
        (self.out / "chrome.dll").write_bytes(b"dll")
        with self.assertRaisesRegex(RuntimeError, "lacks the runtime files: chrome_elf.dll"):
            release_publish.pack(VERSION, "windows-x64", str(self.out), "chrome.exe", "abc123", self.schedule,
                                 None, str(self.staging))

    def test_attach_refuses_an_out_dir_without_runtime_files(self):
        (self.out / "icudtl.dat").unlink()
        gh = AttachingGitHub("abc123", "")
        with self.assertRaisesRegex(RuntimeError, "lacks the runtime files: icudtl.dat"):
            release_publish.attach(VERSION, "linux-x64", str(self.out), "chrome", "abc123", self.schedule,
                                   None, gh, str(self.staging))

    def test_release_at_another_commit_refuses(self):
        gh = AttachingGitHub("other", "")
        gh.created = True
        with self.assertRaisesRegex(RuntimeError, "is at commit other, this build is abc123"):
            release_publish.attach(VERSION, "linux-x64", str(self.out), "chrome", "abc123", self.schedule,
                                   None, gh, str(self.staging))


if __name__ == "__main__":
    unittest.main()
