"""integrate.py --report and apply-series.sh --report (spec 2.3, D5).

fixtures/integrate/clean holds the anchors of three small steps. broken/ is the
same tree with two anchors changed: the <string> include of
window_metadata_controller.cc and the kSelectedLanguages row of the pref store.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

BUILD = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BUILD))
import integrate  # noqa: E402
FIXTURES = Path(__file__).resolve().parent / "fixtures" / "integrate"
STEPS = ["integrate_quiet_startup_infobars", "integrate_profile_window_title",
         "integrate_accept_languages"]


class IntegrateReportTest(unittest.TestCase):
    def setUp(self):
        self.work = Path(tempfile.mkdtemp(prefix="integrate-report-"))
        self.addCleanup(shutil.rmtree, self.work)

    def run_integrate(self, fixture, *extra):
        src = self.work / "src"
        shutil.copytree(FIXTURES / fixture, src)
        cmd = [sys.executable, str(BUILD / "integrate.py"), *extra]
        for step in STEPS:
            cmd += ["--only", step]
        env = dict(os.environ, CHROMIUM_SRC=str(src))
        return subprocess.run(cmd, env=env, capture_output=True, text=True), src

    def test_broken_tree_lists_both_failures_and_exits_1(self):
        report = self.work / "rebase-report.json"
        done, src = self.run_integrate("broken", "--report", str(report))
        self.assertEqual(done.returncode, 1, done.stderr)
        entries = json.loads(report.read_text())
        self.assertEqual(len(entries), 2, entries)
        by_file = {e["file"]: e for e in entries}
        include = by_file["chrome/browser/ui/window_metadata/window_metadata_controller.cc"]
        self.assertEqual(include["edit"], "insert_after")
        self.assertEqual(include["reason"], "anchor not found")
        self.assertEqual(include["marker"], '#include "base/strings/strcat.h"')
        self.assertEqual(include["anchor"], "#include <string>\n\n")
        prefs = by_file["chrome/browser/prefs/chrome_command_line_pref_store.cc"]
        self.assertEqual(prefs["reason"], "anchor not found")
        for entry in entries:
            self.assertEqual(set(entry), {"file", "edit", "marker", "reason", "anchor"})
        # The edits after a failure still ran: the title replace in the same file
        # and both infobar edits of the step before.
        self.assertIn("antidetect-profile-name", (src / "chrome/browser/ui/window_metadata/window_metadata_controller.cc").read_text())
        self.assertIn("no missing-API-keys infobar",
                      (src / "chrome/browser/ui/startup/infobar_utils.cc").read_text())

    def test_clean_tree_writes_an_empty_report_and_exits_0(self):
        report = self.work / "rebase-report.json"
        done, src = self.run_integrate("clean", "--report", str(report))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(json.loads(report.read_text()), [])
        self.assertIn("kAcceptLanguages",
                      (src / "chrome/browser/prefs/chrome_command_line_pref_store.cc").read_text())

    def test_report_appends_to_the_patch_entries(self):
        report = self.work / "rebase-report.json"
        patch_entry = {"file": "0001-a.patch", "edit": "patch", "marker": "", "reason": "git apply refused",
                       "anchor": ""}
        report.write_text(json.dumps([patch_entry]))
        done, _ = self.run_integrate("clean", "--report", str(report))
        self.assertEqual(done.returncode, 1, done.stderr)
        self.assertEqual(json.loads(report.read_text()), [patch_entry])

    def test_repeated_anchor_names_the_count(self):
        src = self.work / "src"
        shutil.copytree(FIXTURES / "clean", src)
        prefs = src / "chrome/browser/prefs/chrome_command_line_pref_store.cc"
        row = "        {switches::kAcceptLang, language::prefs::kSelectedLanguages},\n"
        prefs.write_text(prefs.read_text().replace(row, row * 3))
        report = self.work / "rebase-report.json"
        done = subprocess.run(
            [sys.executable, str(BUILD / "integrate.py"), "--only", "integrate_accept_languages",
             "--report", str(report)],
            env=dict(os.environ, CHROMIUM_SRC=str(src)), capture_output=True, text=True)
        self.assertEqual(done.returncode, 1)
        self.assertEqual([e["reason"] for e in json.loads(report.read_text())], ["anchor found 3 times"])

    def test_missing_file_is_an_entry(self):
        src = self.work / "src"
        shutil.copytree(FIXTURES / "clean", src)
        (src / "chrome/browser/ui/window_metadata/window_metadata_controller.cc").unlink()
        report = self.work / "rebase-report.json"
        done = subprocess.run(
            [sys.executable, str(BUILD / "integrate.py"), "--only", "integrate_profile_window_title",
             "--report", str(report)],
            env=dict(os.environ, CHROMIUM_SRC=str(src)), capture_output=True, text=True)
        self.assertEqual(done.returncode, 1)
        entries = json.loads(report.read_text())
        self.assertEqual([(e["edit"], e["reason"]) for e in entries],
                         [("insert_after", "target missing"), ("replace_once", "target missing")])

    def test_without_report_the_first_failure_stops_the_run(self):
        done, src = self.run_integrate("broken")
        self.assertEqual(done.returncode, 1)
        self.assertIn("anchor not found in chrome/browser/ui/window_metadata/window_metadata_controller.cc", done.stderr)
        self.assertNotIn("antidetect-profile-name", (src / "chrome/browser/ui/window_metadata/window_metadata_controller.cc").read_text())


HOST_SIGNAL_FILES = {
    "content/browser/BUILD.gn":
        '    "antidetect/platform_api_stubs.cc",\n    "antidetect/platform_api_stubs.h",\n',
    integrate.STORAGE_PARTITION:
        '#include "content/browser/background_fetch/background_fetch_context.h"\n'
        "  storage::GetNominalDynamicSettings(\n"
        "      GetPath(), browser_context_->IsOffTheRecord(),\n"
        "      storage::GetDefaultDeviceInfoHelper(), std::move(callback));\n",
    integrate.BLUETOOTH_SERVICE:
        '#include "content/browser/bluetooth/advertisement_client.h"\n'
        "void WebBluetoothServiceImpl::GetAvailability(\n"
        "    GetAvailabilityCallback callback) {\n"
        "  if (GetBluetoothAllowed() != blink::mojom::WebBluetoothResult::SUCCESS) {\n"
        "    std::move(callback).Run(/*result=*/false);\n"
        "    return;\n"
        "  }\n"
        "}\n"
        "void WebBluetoothServiceImpl::RequestDevice() {\n"
        "  RecordRequestDeviceOptions(options);\n"
        "}\n",
    integrate.BLUETOOTH_CHOOSER:
        '#include "content/browser/bluetooth/bluetooth_blocklist.h"\n'
        "  if (!adapter_->IsPresent()) {\n"
        "    PostErrorCallback(WebBluetoothResult::NO_BLUETOOTH_ADAPTER);\n"
        "    return;\n"
        "  }\n",
}
# The tree edits of integrate_host_signals: file, and the marker that the edit leaves.
HOST_SIGNAL_EDITS = [
    ("content/browser/BUILD.gn", "antidetect/claimed_disk.cc"),
    (integrate.STORAGE_PARTITION, integrate.CLAIMED_DISK_INCLUDE),
    (integrate.STORAGE_PARTITION, "antidetect::QuotaDiskHelper()"),
    (integrate.BLUETOOTH_SERVICE, integrate.CLAIMED_BLUETOOTH_INCLUDE),
    (integrate.BLUETOOTH_SERVICE, "std::move(callback).Run(*antidetect_adapter)"),
    (integrate.BLUETOOTH_SERVICE, "antidetect::ClaimedRequestDeviceResult("),
    (integrate.BLUETOOTH_CHOOSER, integrate.CLAIMED_BLUETOOTH_INCLUDE),
    (integrate.BLUETOOTH_CHOOSER, "antidetect::ClaimedBluetoothAdapter().value_or(false)"),
]
HOST_SIGNAL_OVERRIDES = ["claimed_bluetooth.cc", "claimed_bluetooth.h", "claimed_disk.cc", "claimed_disk.h"]


class IntegrateHostSignalsTest(unittest.TestCase):
    """integrate_host_signals on excerpts of Chromium 141 (host-signal-consistency spec C6)."""

    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-host-signals-"))
        self.addCleanup(shutil.rmtree, self.src)
        for rel, text in HOST_SIGNAL_FILES.items():
            (self.src / rel).parent.mkdir(parents=True, exist_ok=True)
            (self.src / rel).write_text(text)

    def integrate(self, *extra):
        return subprocess.run(
            [sys.executable, str(BUILD / "integrate.py"), "--only", "integrate_host_signals", *extra],
            env=dict(os.environ, CHROMIUM_SRC=str(self.src)), capture_output=True, text=True)

    def test_stock_tree_gets_every_edit(self):
        done = self.integrate()
        self.assertEqual(done.returncode, 0, done.stderr)
        for name in HOST_SIGNAL_OVERRIDES:
            self.assertIn(f"copied content/browser/antidetect/{name}", done.stdout)
            self.assertTrue((self.src / "content/browser/antidetect" / name).is_file())
        self.assertEqual(done.stdout.count("edited "), len(HOST_SIGNAL_EDITS))
        for rel, marker in HOST_SIGNAL_EDITS:
            self.assertIn(marker, (self.src / rel).read_text(), rel)
        self.assertNotIn("GetDefaultDeviceInfoHelper", (self.src / integrate.STORAGE_PARTITION).read_text())

    def test_rerun_changes_nothing(self):
        self.integrate()
        before = {rel: (self.src / rel).read_text() for rel in HOST_SIGNAL_FILES}
        done = self.integrate()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertNotIn("edited ", done.stdout)
        self.assertEqual({rel: (self.src / rel).read_text() for rel in HOST_SIGNAL_FILES}, before)

    def test_tree_without_the_edited_lines_is_refused(self):
        for rel in HOST_SIGNAL_FILES:
            (self.src / rel).write_text("// the lines moved\n")
        report = self.src / "report.json"
        done = self.integrate("--report", str(report))
        self.assertEqual(done.returncode, 1)
        entries = json.loads(report.read_text())
        self.assertEqual([(e["file"], e["marker"], e["reason"]) for e in entries],
                         [(rel, marker, "anchor not found") for rel, marker in HOST_SIGNAL_EDITS])
        stopped = self.integrate()
        self.assertEqual(stopped.returncode, 1)
        self.assertIn("anchor not found in content/browser/BUILD.gn", stopped.stderr)


def git(cwd, *args):
    subprocess.run(["git", "-c", "core.hooksPath=/dev/null", "-C", str(cwd), *args], check=True,
                   capture_output=True, text=True)


class ApplySeriesReportTest(unittest.TestCase):
    """apply-series.sh on a git tree with a fake engine folder of three patches."""

    def setUp(self):
        self.work = Path(tempfile.mkdtemp(prefix="apply-series-report-"))
        self.addCleanup(shutil.rmtree, self.work)
        self.src = self.work / "src"
        self.src.mkdir()
        git(self.src, "init", "-q")
        (self.src / "base.txt").write_text("one\n")
        git(self.src, "add", "base.txt")
        git(self.src, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "base")
        engine = self.work / "engine"
        (engine / "build").mkdir(parents=True)
        (engine / "patches").mkdir()
        (engine / "args").mkdir()
        (engine / "args" / "common.gni").write_text("# args\n")
        for name in ("apply-series.sh", "lib.sh"):
            shutil.copy(BUILD / name, engine / "build" / name)
        good = "new file mode 100644\n--- /dev/null\n+++ b/new-{0}.txt\n@@ -0,0 +1 @@\n+{0}\n"
        bad = "--- a/base.txt\n+++ b/base.txt\n@@ -1 +1 @@\n-missing\n+two\n"
        (engine / "patches" / "0001-good.patch").write_text(good.format("a"))
        (engine / "patches" / "0002-bad.patch").write_text(bad)
        (engine / "patches" / "0003-bad.patch").write_text(bad.replace("base.txt", "absent.txt"))
        (engine / "patches" / "series").write_text("0001-good.patch\n0002-bad.patch\n0003-bad.patch\n")
        self.script = engine / "build" / "apply-series.sh"
        self.env = dict(os.environ, CHROMIUM_SRC=str(self.src), ENGINE_DIR=str(engine))

    def test_report_lists_each_refused_patch(self):
        report = self.work / "rebase-report.json"
        done = subprocess.run(["bash", str(self.script), "--report", str(report)], env=self.env,
                              capture_output=True, text=True)
        self.assertEqual(done.returncode, 1, done.stderr)
        entries = json.loads(report.read_text())
        self.assertEqual([(e["file"], e["edit"]) for e in entries],
                         [("0002-bad.patch", "patch"), ("0003-bad.patch", "patch")])
        self.assertTrue((self.src / "new-a.txt").exists())

    def test_without_report_the_first_refused_patch_stops(self):
        done = subprocess.run(["bash", str(self.script)], env=self.env, capture_output=True, text=True)
        self.assertNotEqual(done.returncode, 0)
        self.assertNotIn("applying 0003-bad.patch", done.stdout)


if __name__ == "__main__":
    unittest.main()
