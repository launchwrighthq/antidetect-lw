"""Issue body of the release routine (spec 2026-11-22-engine-version-updates 2.3, D6)."""

import json
import pathlib
import sys
import tempfile
import unittest

BUILD_DIR = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BUILD_DIR))

from release_issue import (  # noqa: E402
    ReportError, compile_excerpt, issue_title, load_report, render_issue_body, validate_report,
)

REPORT = BUILD_DIR / "tests" / "fixtures" / "versions" / "rebase-report-two.json"


class IssueBodyTest(unittest.TestCase):
    def setUp(self):
        self.entries = load_report(str(REPORT))
        self.body = render_issue_body(
            "158.0.8127.36", "2026-11-17", "141.0.7390.54", self.entries, "fail",
            compile_log="[1/9] CXX a.o\n../../chrome/a.cc:12:3: error: no member named 'x'\n  x();\n",
        )

    def test_title(self):
        self.assertEqual(issue_title("158.0.8127.36"), "Engine release 158.0.8127.36")

    def test_header_names_version_stable_date_and_previous_engine(self):
        self.assertIn("`158.0.8127.36`", self.body)
        self.assertIn("2026-11-17", self.body)
        self.assertIn("`141.0.7390.54`", self.body)

    def test_every_report_entry_has_a_row(self):
        self.assertEqual(len(self.entries), 2)
        rows = [line for line in self.body.splitlines() if line.startswith("| `")]
        self.assertEqual(len(rows), 2)
        for entry, row in zip(self.entries, rows):
            for field in ("file", "edit", "marker", "reason"):
                self.assertIn(entry[field], row, f"{field} missing from {row}")

    def test_compile_excerpt_is_included(self):
        self.assertIn("## Error excerpt", self.body)
        self.assertIn("error: no member named 'x'", self.body)

    def test_resolver_brief_is_included(self):
        for text in (
            "SHALLOW=1 engine/build/sync-chromium.sh",
            "engine/build/integrate.py",
            "engine/overrides/",
            "integrate.py --report rebase-report.json",
            "Push to `engine-release/158.0.8127.36`",
            "lw-land",
        ):
            self.assertIn(text, self.body)

    def test_pending_and_passed_states(self):
        pending = render_issue_body("158.0.8127.36", "2026-11-17", "141.0.7390.54")
        self.assertIn("pending", pending)
        self.assertIn("No report yet.", pending)
        passed = render_issue_body("158.0.8127.36", "2026-11-17", "141.0.7390.54", [], "pass")
        self.assertIn("passed", passed)
        self.assertNotIn("## Error excerpt", passed)

    def test_pipe_in_a_cell_is_escaped(self):
        entry = {"file": "a.cc", "edit": "replace_once", "marker": "m", "reason": "a | b\nc"}
        body = render_issue_body("158.0.8127.36", "2026-11-17", "141.0.7390.54", [entry], "fail")
        self.assertIn("a \\| b c", body)


class ReportFileTest(unittest.TestCase):
    def test_entries_object_form_is_accepted(self):
        entries = validate_report({"entries": [
            {"file": "f", "edit": "patch", "marker": "m", "reason": "r"}]}, "x")
        self.assertEqual(len(entries), 1)

    def test_entry_without_a_field_is_refused_by_index(self):
        with self.assertRaises(ReportError) as caught:
            validate_report([{"file": "f", "edit": "patch", "marker": "m"}], "report.json")
        self.assertIn("entry 0 lacks reason", str(caught.exception))

    def test_non_json_report_is_refused(self):
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as handle:
            handle.write("not json")
        with self.assertRaises(ReportError):
            load_report(handle.name)
        pathlib.Path(handle.name).unlink()

    def test_excerpt_falls_back_to_the_tail(self):
        text = "\n".join(f"line {n}" for n in range(100))
        self.assertTrue(compile_excerpt(text).endswith("line 99"))
        self.assertNotIn("line 10\n", compile_excerpt(text))

    def test_fixture_report_is_the_spec_shape(self):
        data = json.loads(REPORT.read_text())
        self.assertEqual(set(data[0]), {"file", "edit", "marker", "reason", "anchor"})


if __name__ == "__main__":
    unittest.main()
