"""integrate_emulated_frame_hit_test on a stock Chromium excerpt."""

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
    "viz::FrameSinkId WebFrameWidgetImpl::GetFrameSinkIdAtPoint(\n"
    "    const gfx::PointF& point_in_dips,\n"
    "    gfx::PointF* local_point_in_dips) {\n" + integrate.FRAME_SINK_HIT_TEST + "\n"
    "  Node* result_node = result.InnerNode();\n"
    "}\n"
)


class IntegrateEmulatedFrameHitTest(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-hit-test-"))
        self.addCleanup(shutil.rmtree, self.src)
        self.target = self.src / integrate.FRAME_WIDGET
        self.target.parent.mkdir(parents=True)
        self.target.write_text(STOCK)

    def integrate(self):
        done = subprocess.run(
            [sys.executable, str(BUILD / "integrate.py"), "--only", "integrate_emulated_frame_hit_test"],
            env=dict(os.environ, CHROMIUM_SRC=str(self.src)), capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        return self.target.read_text()

    def test_the_hit_test_point_is_divided_by_the_emulation_scale(self):
        text = self.integrate()
        self.assertNotIn(integrate.FRAME_SINK_HIT_TEST, text)
        scale = text.index("1 / GetPage()->GetChromeClient().InputEventsScaleForEmulation()")
        self.assertLess(text.index("widget_base_->DIPsToBlinkSpace(point_in_dips)"), scale)
        self.assertLess(scale, text.index("CoreHitTestResultAt(antidetect_hit_point)"))

    def test_rerun_changes_nothing(self):
        first = self.integrate()
        self.assertEqual(self.integrate(), first)


if __name__ == "__main__":
    unittest.main()
