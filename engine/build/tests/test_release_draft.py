"""release_draft.draft_release_file on reading A of fixtures/readings (spec 2.5)."""

import json
import sys
import unittest
from pathlib import Path

BUILD = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BUILD))
import release_draft  # noqa: E402

READINGS = Path(__file__).resolve().parent / "fixtures" / "readings"
PREVIOUS = str(READINGS / "chrome-141.json")


class ReleaseDraftTest(unittest.TestCase):
    def setUp(self):
        self.reading = json.loads((READINGS / "reading-a.json").read_text())
        self.measured = json.loads((READINGS / "chrome-152.json").read_text())
        self.draft = release_draft.draft_release_file(152, self.reading, PREVIOUS, measured_on="2026-11-23")

    def test_shape_matches_the_release_files(self):
        self.assertEqual(list(self.draft), list(self.measured))
        self.assertEqual(set(self.draft["userAgent"]), {"Windows", "macOS", "Linux", "Android"})

    def test_linux_values_are_measured(self):
        self.assertEqual(self.draft["major"], 152)
        self.assertEqual(self.draft["fullVersion"], "152.0.7977.54")
        self.assertEqual(self.draft["stableDate"], "2026-11-23")
        self.assertEqual(self.draft["brands"], self.measured["brands"])
        self.assertEqual(self.draft["fullVersionList"], self.measured["fullVersionList"])
        self.assertEqual(self.draft["userAgent"]["Linux"], self.measured["userAgent"]["Linux"])

    def test_other_platforms_use_the_previous_templates(self):
        previous = json.loads(Path(PREVIOUS).read_text())
        for platform in ("Windows", "macOS", "Android"):
            want = previous["userAgent"][platform].replace("Chrome/141.0.0.0", "Chrome/152.0.0.0")  # publish-audit: allow UA
            self.assertEqual(self.draft["userAgent"][platform], want)
        self.assertEqual(self.draft["plugins"], previous["plugins"])
        self.assertEqual(self.draft["mimeTypes"], previous["mimeTypes"])

    def test_source_marks_inferred_values_and_impersonate_is_null(self):
        self.assertEqual(self.draft["impersonate"], {"Windows": None, "macOS": None, "Linux": None, "Android": None})
        source = self.draft["source"]
        self.assertIn("Measured on 2026-11-23 from google-chrome-stable 152.0.7977.54", source)
        self.assertIn("GREASE entry Not?A_Brand 24 with 24.0.0.0 in fullVersionList", source)  # publish-audit: allow UA
        self.assertIn("Inferred: the Windows, macOS and Android user agents are the Chrome 141 templates", source)
        self.assertIn("copied from chrome-141.json", source)

    def test_reading_of_another_major_is_refused(self):
        with self.assertRaisesRegex(ValueError, "Chrome 152.0.7977.54, the draft wants major 153"):
            release_draft.draft_release_file(153, self.reading, PREVIOUS)

    def test_headless_reading_is_refused(self):
        self.reading["navigator"]["userAgent"] = self.reading["navigator"]["userAgent"].replace(
            "Chrome/", "HeadlessChrome/")
        with self.assertRaisesRegex(ValueError, "headless"):
            release_draft.draft_release_file(152, self.reading, PREVIOUS)


if __name__ == "__main__":
    unittest.main()
