"""Text rules of the engine workflows (spec 2026-11-22-engine-version-updates D4, D6)."""

import pathlib
import re
import unittest

REPO = pathlib.Path(__file__).resolve().parents[3]
WORKFLOWS = REPO / ".github" / "workflows"
WATCH = WORKFLOWS / "engine-release-watch.yml"
PUBLISH = WORKFLOWS / "engine-release-publish.yml"
SCHEDULE_GATE = "if: github.event_name != 'schedule' || vars.ENGINE_RELEASE_SCHEDULE == 'on'"
ADAPTER = REPO / "engine" / "build" / "release_github.py"

FORBIDDEN = {
    "git merge": re.compile(r"\bgit\s+merge\b"),
    "gh pr merge": re.compile(r"\bgh\s+pr\s+merge\b"),
    "push to main": re.compile(r"\bgit\s+push\b[^\n]*(\bmain\b|refs/heads/main\b|HEAD:main\b)"),
}


class WatchWorkflowTest(unittest.TestCase):
    def setUp(self):
        self.text = WATCH.read_text()

    def test_daily_schedule(self):
        self.assertRegex(self.text, r"(?m)^\s*-\s*cron:\s*'0 6 \* \* \*'\s*$")
        self.assertRegex(self.text, r"(?m)^\s*workflow_dispatch:")

    def test_one_concurrency_group(self):
        groups = re.findall(r"(?m)^\s*group:\s*(\S+)\s*$", self.text)
        self.assertEqual(groups, ["engine-release-watch"])
        self.assertRegex(self.text, r"(?m)^concurrency:\s*$")

    def test_push_on_release_branches_reruns_the_routine(self):
        self.assertRegex(self.text, r"(?ms)^\s*push:\s*\n\s*branches:\s*\n\s*-\s*'engine-release/\*\*'")

    def test_apply_check_steps_and_runner(self):
        for text in (
            "runs-on: ubicloud-standard-30",
            'SHALLOW: "1"',
            "engine/build/sync-chromium.sh",
            "rm -f rebase-report.json",
            "engine/build/apply-series.sh --report rebase-report.json",
            "python3 engine/build/integrate.py --report rebase-report.json",
            "python3 engine/build/brand.py --check",
            "engine/build/gn-gen.sh linux-x64",
            "release_watch.py watch",
        ):
            self.assertIn(text, self.text)


class ScheduleSwitchTest(unittest.TestCase):
    """Amendment A2: no scheduled run does work until the repository variable is on."""

    def test_every_scheduled_workflow_gates_its_first_job(self):
        for path, job in ((WATCH, "detect"), (PUBLISH, "publish")):
            text = path.read_text()
            self.assertRegex(text, r"(?m)^\s*schedule:", path.name)
            self.assertIn(f"  {job}:\n    {SCHEDULE_GATE}\n", text, path.name)


class NoMergeRuleTest(unittest.TestCase):
    def test_no_engine_workflow_merges_or_pushes_to_main(self):
        files = sorted(WORKFLOWS.glob("engine-*.yml"))
        self.assertIn(WATCH, files)
        for path in files + [ADAPTER]:
            text = path.read_text()
            for name, pattern in FORBIDDEN.items():
                self.assertIsNone(pattern.search(text), f"{path.name} holds a {name}")

    def test_adapter_pushes_only_release_branches(self):
        pushes = re.findall(r'"push",[^\]]*\]', ADAPTER.read_text())
        self.assertEqual(len(pushes), 1)
        self.assertIn("refs/heads/{branch_name(version)}", pushes[0])


if __name__ == "__main__":
    unittest.main()
