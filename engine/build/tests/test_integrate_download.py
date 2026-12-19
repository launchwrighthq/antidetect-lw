"""integrate_automation_download (download access).

The step copies the download store, its download manager delegate and the seven
download methods into the automation folder, and lists each in the
chrome/browser:core target. It needs no stock-file change: the store attaches to
the download manager at run time.
"""

import contextlib
import io
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

TESTS = Path(__file__).resolve().parent
BUILD = TESTS.parent
sys.path.insert(0, str(BUILD))
import integrate  # noqa: E402

OVERRIDES = Path(integrate.OVERRIDES)
DIR = integrate.AUTOMATION_DIR
CORE_LINE = '    "//' + DIR + '%s",\n'
# The endpoint step lists snapshot_method.cc; the download step inserts after it.
STOCK_BUILD = (
    'source_set("core") {\n'
    "  sources = [\n"
    + CORE_LINE % "snapshot_method.cc"
    + "  ]\n"
    "}\n"
)
METHODS = (
    "SetDownloadPolicy",
    "ClearDownloadPolicy",
    "StartDownload",
    "ReadDownloads",
    "ReadDownloadBody",
    "WaitForDownload",
    "CancelDownload",
)


class IntegrateDownloadTest(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-download-"))
        self.addCleanup(shutil.rmtree, self.src)
        self.build = self.src / integrate.AUTOMATION_BUILD
        self.build.parent.mkdir(parents=True)
        self.build.write_text(STOCK_BUILD)
        saved = integrate.SRC
        integrate.SRC = str(self.src)
        self.addCleanup(setattr, integrate, "SRC", saved)

    def integrate(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), \
                contextlib.redirect_stderr(io.StringIO()):
            integrate.integrate_automation_download()
        return out.getvalue()

    def test_each_source_is_copied_and_listed(self):
        self.integrate()
        build = self.build.read_text()
        for name in integrate.AUTOMATION_DOWNLOAD_FILES:
            with self.subTest(name=name):
                copied = self.src / DIR / name
                self.assertTrue(copied.is_file())
                self.assertEqual(copied.read_text(),
                                 (OVERRIDES / DIR / name).read_text())
                self.assertIn(CORE_LINE % name, build)

    def test_the_list_has_the_store_the_delegate_and_the_methods(self):
        names = integrate.AUTOMATION_DOWNLOAD_FILES
        for part in ("download_store.cc", "download_delegate.cc",
                     "download_methods.cc", "download_hub.cc"):
            with self.subTest(part=part):
                self.assertIn(part, names)

    def test_the_methods_file_defines_the_seven_handlers(self):
        self.integrate()
        text = (self.src / DIR / "download_methods.cc").read_text()
        for name in METHODS:
            with self.subTest(method=name):
                self.assertIn("void " + name + "(", text)

    def test_a_rerun_changes_nothing(self):
        first = self.integrate()
        self.assertIn("copied", first)
        self.assertIn("edited", first)
        after_first = self.build.read_text()
        again = self.integrate()
        self.assertNotIn("copied", again)
        self.assertNotIn("edited", again)
        self.assertEqual(self.build.read_text(), after_first)

    def test_a_missing_anchor_stops_the_run(self):
        self.build.write_text("// no anchor\n")
        with self.assertRaises(SystemExit):
            self.integrate()


if __name__ == "__main__":
    unittest.main()
