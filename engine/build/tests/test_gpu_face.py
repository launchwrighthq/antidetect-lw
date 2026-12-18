"""gpu_checks.face_diff and its summary rows (leak-test-fixes spec D2)."""

import copy
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "hardware-probe"))
from gpu_checks import face_diff, summary_rows  # noqa: E402

FACE = {
    "parameters": {"MAX_TEXTURE_SIZE": 16384, "UNMASKED_RENDERER_WEBGL": "GPU"},
    "extensions": ["EXT_a", "EXT_b"],
    "shaderPrecision": {"VERTEX_SHADER.HIGH_FLOAT": {"rangeMin": 127, "rangeMax": 127, "precision": 23}},
    "limits": {"MAX_TEXTURE_SIZE": {"limit": 16384, "atLimit": "NO_ERROR", "aboveLimit": "INVALID_VALUE"}},
}
CONFIG = {
    "navigator": {"platform": "Linux x86_64", "userAgentData": {"mobile": False}},
    "webgl": {"unmaskedRenderer": "GPU", "unmaskedVendor": "V", "extensions": ["EXT_a", "EXT_b"],
              "parameters": {"MAX_TEXTURE_SIZE": 16384}},
}


def summary(face):
    return {"renderer": "GPU", "MAX_TEXTURE_SIZE": 16384, "face": face}


class FaceDiffTest(unittest.TestCase):
    def test_same_face_has_no_difference(self):
        self.assertEqual(face_diff(FACE, copy.deepcopy(FACE)), [])

    def test_names_each_part_that_differs(self):
        scope = copy.deepcopy(FACE)
        scope["extensions"].reverse()
        scope["parameters"]["MAX_TEXTURE_SIZE"] = 8192
        scope["shaderPrecision"]["VERTEX_SHADER.HIGH_FLOAT"]["precision"] = 10
        scope["limits"]["MAX_TEXTURE_SIZE"]["atLimit"] = "INVALID_VALUE"
        self.assertEqual(face_diff(FACE, scope), [
            "extensions", "parameters.MAX_TEXTURE_SIZE", "shaderPrecision.VERTEX_SHADER.HIGH_FLOAT",
            "limits.MAX_TEXTURE_SIZE"])

    def test_missing_context(self):
        self.assertEqual(face_diff(FACE, None), ["no context"])
        self.assertEqual(face_diff({"error": "x"}, FACE), ["no page context"])

    def test_summary_row_per_scope_and_version(self):
        result = {"webgl": FACE, "webgl2": FACE, "iframe": {"webgl": summary(FACE), "webgl2": summary(FACE)}}
        result["dedicatedWorker"] = {"webgl": summary(dict(FACE, extensions=["EXT_a"])), "webgl2": summary(FACE)}
        rows = {r[1]: r[3] for r in summary_rows(CONFIG, result) if "face" in r[1]}
        self.assertEqual(rows["WebGL1 face that differs from the page (iframe)"], [])
        self.assertEqual(rows["WebGL1 face that differs from the page (dedicatedWorker)"], ["extensions"])
        self.assertEqual(rows["WebGL2 face that differs from the page (sharedWorker)"], ["no context"])
        self.assertTrue(all(r[6] is None for r in summary_rows(CONFIG, result) if "face" in r[1]))


if __name__ == "__main__":
    unittest.main()
