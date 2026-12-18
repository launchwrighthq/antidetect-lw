"""integrate_popup_window_size on a stock Chromium excerpt (app spec D43)."""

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

STOCK = (
    "void GetSavedWindowBoundsAndShowState(const Browser* browser,\n"
    "                                      gfx::Rect* bounds,\n"
    "                                      ui::mojom::WindowShowState* show_state) {\n"
    "  const base::CommandLine& parsed_command_line =\n"
    "      *base::CommandLine::ForCurrentProcess();\n"
    "\n" + integrate.WINDOW_SIZE_FROM_COMMAND_LINE + "}\n"
)


class IntegratePopupWindowSizeTest(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-popup-"))
        self.addCleanup(shutil.rmtree, self.src)
        self.target = self.src / integrate.BROWSER_WINDOW_STATE
        self.target.parent.mkdir(parents=True)
        self.target.write_text(STOCK)

    def integrate(self):
        done = subprocess.run(
            [sys.executable, str(BUILD / "integrate.py"), "--only", "integrate_popup_window_size"],
            env=dict(os.environ, CHROMIUM_SRC=str(self.src)), capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        return self.target.read_text()

    def test_only_a_tabbed_window_reads_the_command_line_size(self):
        text = self.integrate()
        self.assertNotIn(integrate.WINDOW_SIZE_FROM_COMMAND_LINE, text)
        self.assertEqual(text.count("UpdateWindowBoundsAndShowStateFromCommandLine("), 1)
        self.assertLess(text.index("if (browser->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL) {"),
                        text.index("UpdateWindowBoundsAndShowStateFromCommandLine("))

    def test_rerun_changes_nothing(self):
        first = self.integrate()
        self.assertEqual(self.integrate(), first)


if __name__ == "__main__":
    unittest.main()
