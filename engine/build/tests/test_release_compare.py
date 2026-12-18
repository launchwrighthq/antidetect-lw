"""release_compare.compare on the readings of fixtures/readings (spec 2.5, D9).

The readings have the result shape of hardware-probe/run.py and carry the
values of chrome-152.json: A is Google Chrome 152.0.7977.54, B and C are an
engine at 152.0.7977.61.
"""

import copy
import json
import subprocess
import sys
import unittest
from pathlib import Path

BUILD = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BUILD))
import release_compare  # noqa: E402

READINGS = Path(__file__).resolve().parent / "fixtures" / "readings"
ENGINE = "152.0.7977.61"
VERSION_OUTPUT = "Chromium 152.0.7977.61\n"


def load(name):
    return json.loads((READINGS / name).read_text())


class ReleaseCompareTest(unittest.TestCase):
    def setUp(self):
        self.a = load("reading-a.json")
        self.b = load("reading-b.json")
        self.c = load("reading-c.json")
        self.release = load("chrome-152.json")

    def run_compare(self, version_output=VERSION_OUTPUT, major=152):
        return release_compare.compare(self.a, self.b, self.c, self.release, ENGINE, version_output, major)

    def assert_one(self, prefix):
        found = self.run_compare()
        self.assertEqual(len(found), 1, found)
        self.assertTrue(found[0].startswith(prefix), found)

    def test_equal_readings_pass(self):
        self.assertEqual(self.run_compare(), [])

    def test_real_chrome_brand_order(self):
        brands = self.a["navigator"]["uaBrands"]
        brands[0], brands[2] = brands[2], brands[0]
        self.assert_one("A page brand order")

    def test_real_chrome_grease_entry(self):
        self.a["navigator"]["uaBrands"][1] = "Not?A_Brand/99"
        self.assert_one("A page GREASE entry")

    def test_real_chrome_brand_name(self):
        self.a["headers"]["/echo"]["sec-ch-ua"] = '"Chromium";v="152", "Not_A Brand";v="24", "Google Chrome";v="152"'
        self.assert_one("A header Sec-CH-UA brand names")

    def test_real_chrome_of_another_major_names_both(self):
        for item in self.a["high"]["fullVersionList"]:
            if item["brand"] == "Google Chrome":
                item["version"] = "153.0.8000.10"
        found = self.run_compare()
        self.assertIn("A major: real Chrome is 153, the check wants 152", found)

    def test_engine_page_user_agent(self):
        self.b["navigator"]["userAgent"] = self.b["navigator"]["userAgent"].replace("152.0.0.0", "141.0.0.0")  # publish-audit: allow UA
        self.assert_one("B page userAgent")

    def test_engine_app_version(self):
        self.b["serviceWorker"]["navigator"]["appVersion"] = "5.0 (X11)"
        self.assert_one("B service worker appVersion")

    def test_engine_worker_full_version_from_release_not_engine(self):
        for item in self.b["dedicatedWorker"]["high"]["fullVersionList"]:
            if item["brand"] != "Not?A_Brand":
                item["version"] = "152.0.7977.54"
        self.assert_one("B dedicated worker fullVersionList")

    def test_engine_service_worker_brands(self):
        self.b["serviceWorker"]["navigator"]["uaBrands"].reverse()
        self.assert_one("B service worker brand order")

    def test_engine_missing_service_worker(self):
        self.b["serviceWorker"] = {"error": "service worker: timeout"}
        self.assert_one("B service worker: no reading")

    def test_engine_headers(self):
        self.b["headers"]["/echo"]["sec-ch-ua-full-version-list"] = (
            '"Chromium";v="152.0.7977.54", "Not?A_Brand";v="24.0.0.0", "Google Chrome";v="152.0.7977.54"')  # publish-audit: allow UA
        self.assert_one("B headers Sec-CH-UA-Full-Version-List")
        self.b = load("reading-b.json")
        self.b["headers"]["/echo"]["User-Agent"] = "Mozilla/5.0 HeadlessChrome"
        self.assert_one("B headers User-Agent")

    def test_engine_plugins(self):
        self.b["plugins"]["plugins"] = self.b["plugins"]["plugins"][:1]
        self.assert_one("B page plugins")

    def test_stock_engine_grease_position(self):
        brands = self.c["navigator"]["uaBrands"]
        brands[0], brands[1] = brands[1], brands[0]
        self.assert_one("C GREASE entry and position")

    def test_engine_version_major(self):
        found = self.run_compare(version_output="Chromium 153.0.8000.10\n")
        self.assertEqual(len(found), 1, found)
        self.assertTrue(found[0].startswith("chrome --version major: got 153"), found)

    def test_release_file_untouched_by_compare(self):
        before = copy.deepcopy(self.release)
        self.run_compare()
        self.assertEqual(self.release, before)

    def test_command_line_exit_codes(self):
        cmd = [sys.executable, str(BUILD / "release_compare.py"), "--a", str(READINGS / "reading-a.json"),
               "--b", str(READINGS / "reading-b.json"), "--c", str(READINGS / "reading-c.json"),
               "--release", str(READINGS / "chrome-152.json"), "--engine-version", ENGINE,
               "--chrome-version-output", VERSION_OUTPUT]
        self.assertEqual(subprocess.run(cmd + ["--major", "152"], capture_output=True).returncode, 0)
        wrong = subprocess.run(cmd + ["--major", "153"], capture_output=True, text=True)
        self.assertEqual(wrong.returncode, 1)
        self.assertIn("mismatch: A major: real Chrome is 152, the check wants 153", wrong.stdout)


if __name__ == "__main__":
    unittest.main()
