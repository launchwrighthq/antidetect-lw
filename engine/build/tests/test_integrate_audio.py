"""integrate_audio_noise and integrate_analyser_noise on stock Chromium excerpts (spec D4)."""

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

INCLUDE = '#include "third_party/blink/renderer/modules/webaudio/offline_audio_destination_node.h"\n'
TAIL = "    DispatchEvent(*OfflineAudioCompletionEvent::Create(rendered_buffer));\n"
STOCK = INCLUDE + "\nvoid F() {\n" + integrate.AUDIO_RENDERED + TAIL + "}\n"


class IntegrateAudioNoiseTest(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-audio-"))
        self.addCleanup(shutil.rmtree, self.src)
        self.target = self.src / integrate.OFFLINE_AUDIO
        self.target.parent.mkdir(parents=True)

    def integrate(self):
        done = subprocess.run(
            [sys.executable, str(BUILD / "integrate.py"), "--only", "integrate_audio_noise"],
            env=dict(os.environ, CHROMIUM_SRC=str(self.src)), capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        return self.target.read_text()

    def assert_noised_once(self, text):
        self.assertEqual(text.count("MaybeNoiseRenderedAudio("), 1)
        self.assertEqual(text.count("platform/antidetect/noise.h"), 1)
        self.assertNotIn("NextSigned(1e-7)", text)
        # The noise runs after the null check and before the complete event.
        self.assertLess(text.index(integrate.AUDIO_RENDERED), text.index("MaybeNoiseRenderedAudio"))
        self.assertLess(text.index("MaybeNoiseRenderedAudio"), text.index(TAIL))

    def test_stock_tree_gets_one_call(self):
        self.target.write_text(STOCK)
        self.assert_noised_once(self.integrate())

    def test_offset_noise_is_replaced(self):
        older = STOCK.replace(integrate.AUDIO_RENDERED,
                              integrate.AUDIO_RENDERED + integrate.AUDIO_OFFSET_NOISE)
        self.target.write_text(older)
        self.assert_noised_once(self.integrate())

    def test_rerun_changes_nothing(self):
        self.target.write_text(STOCK)
        first = self.integrate()
        self.assertEqual(self.integrate(), first)


ANALYSER_INCLUDE = '#include "third_party/blink/renderer/platform/audio/vector_math.h"\n'
BYTE_LOOP = "      UNSAFE_TODO(destination[i]) =\n          static_cast<unsigned char>(ClampTo(scaled_value, 0, UCHAR_MAX));\n    }\n"
STOCK_ANALYSER = (ANALYSER_INCLUDE + "\nvoid Frequency() {\n  if (len > 0) {\n"
                  + integrate.ANALYSER_FLOAT_LOOPS[0] + "  }\n}\n\nvoid Bytes() {\n  if (len > 0) {\n"
                  + BYTE_LOOP + "  }\n}\n\nvoid TimeDomain() {\n  if (len > 0) {\n"
                  + integrate.ANALYSER_FLOAT_LOOPS[1] + "  }\n}\n")


class IntegrateAnalyserNoiseTest(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-analyser-"))
        self.addCleanup(shutil.rmtree, self.src)
        self.target = self.src / integrate.REALTIME_ANALYSER
        self.target.parent.mkdir(parents=True)

    def integrate(self, expect_ok=True):
        done = subprocess.run(
            [sys.executable, str(BUILD / "integrate.py"), "--only", "integrate_analyser_noise"],
            env=dict(os.environ, CHROMIUM_SRC=str(self.src)), capture_output=True, text=True)
        self.assertEqual(done.returncode == 0, expect_ok, done.stdout + done.stderr)
        return self.target.read_text()

    def test_stock_tree_noises_both_float_reads(self):
        self.target.write_text(STOCK_ANALYSER)
        text = self.integrate()
        self.assertEqual(text.count("platform/antidetect/noise.h"), 1)
        self.assertEqual(text.count(integrate.ANALYSER_NOISE), 2)
        for loop in integrate.ANALYSER_FLOAT_LOOPS:
            self.assertIn(loop + integrate.ANALYSER_NOISE, text)
        self.assertNotIn(BYTE_LOOP + integrate.ANALYSER_NOISE, text)

    def test_rerun_changes_nothing(self):
        self.target.write_text(STOCK_ANALYSER)
        first = self.integrate()
        self.assertEqual(self.integrate(), first)

    def test_missing_anchor_fails(self):
        self.target.write_text(STOCK_ANALYSER.replace(integrate.ANALYSER_FLOAT_LOOPS[1], ""))
        self.integrate(expect_ok=False)


if __name__ == "__main__":
    unittest.main()
