"""Release watch CLI on a recorded fake GitHub (spec 2026-11-22-engine-version-updates 2.3, D4)."""

import datetime
import hashlib
import io
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import types
import unittest
from unittest import mock

BUILD_DIR = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BUILD_DIR))

import release_watch  # noqa: E402
from release_github import GitHub  # noqa: E402
from release_versions import SCHEDULE_URL, fetch_json, versions_url  # noqa: E402

FIXTURES = BUILD_DIR / "tests" / "fixtures" / "versions"
EMPTY_REPORT = str(FIXTURES / "rebase-report-empty.json")
TWO_REPORT = str(FIXTURES / "rebase-report-two.json")
RECORDED = {
    versions_url("linux"): "linux-stable-2026-11-22.json",
    versions_url("win"): "win-stable-2026-11-22.json",
    SCHEDULE_URL: "milestone-schedule-2026-11-22.json",
}
TODAY = datetime.date(2026, 11, 22)
MUTATIONS = {"create_release_branch", "create_issue", "edit_issue", "close_issue", "dispatch_build"}


def recorded_fetch(url):
    """Answer as the services do: chromiumdash gives one milestone per `mstone` request."""
    base, _, query = url.partition("?mstone=")
    answer = json.loads((FIXTURES / RECORDED[base]).read_text())
    if query:
        answer = {"mstones": [m for m in answer["mstones"] if m["mstone"] == int(query)]}
    return answer


class FakeGitHub:
    """In-memory stand-in for release_github.GitHub that records every call."""

    def __init__(self, published=(), branches=None, issues=None, runs=None):
        self.published = list(published)
        self.branches = dict(branches or {})
        self.issues = list(issues or [])
        self.runs = dict(runs or {})
        self.calls = []

    def _call(self, name, *args):
        self.calls.append((name, *args))

    def mutations(self):
        return [call for call in self.calls if call[0] in MUTATIONS]

    def published_versions(self):
        self._call("published_versions")
        return list(self.published)

    def release_branches(self):
        self._call("release_branches")
        return dict(self.branches)

    def fetch_main(self):
        self._call("fetch_main")

    def main_chromium_tag(self):
        return "141.0.7390.54"

    def create_release_branch(self, version):
        self._call("create_release_branch", version)
        sha = hashlib.sha1(version.encode()).hexdigest()
        self.branches[version] = sha
        return sha

    def find_issue(self, title):
        self._call("find_issue", title)
        return next((dict(issue) for issue in self.issues if issue["title"] == title), None)

    def create_issue(self, title, body):
        self._call("create_issue", title)
        number = 100 + len(self.issues)
        issue = {"number": number, "title": title, "state": "OPEN", "body": body,
                 "url": f"https://github.example/issues/{number}"}
        self.issues.append(issue)
        return issue

    def edit_issue(self, number, body):
        self._call("edit_issue", number)
        next(issue for issue in self.issues if issue["number"] == number)["body"] = body

    def close_issue(self, number, comment):
        self._call("close_issue", number, comment)
        next(issue for issue in self.issues if issue["number"] == number)["state"] = "CLOSED"

    def runs_for_commit(self, sha):
        self._call("runs_for_commit", sha)
        return list(self.runs.get(sha, []))

    def dispatch_build(self, version):
        self._call("dispatch_build", version)
        sha = self.branches[version]
        self.runs.setdefault(sha, []).append({"databaseId": 900 + len(self.calls), "status": "queued"})


def run_cli(argv, github, today=TODAY, fetch=recorded_fetch):
    out, err = io.StringIO(), io.StringIO()
    code = release_watch.main(argv, fetch=fetch, github=github, today=today, out=out, err=err)
    return code, out.getvalue(), err.getvalue()


class PlanCommandTest(unittest.TestCase):
    def test_plan_prints_json_and_the_step_summary(self):
        with tempfile.TemporaryDirectory() as scratch:
            summary = os.path.join(scratch, "summary.md")
            with mock.patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": summary}):
                code, out, _ = run_cli(["plan"], FakeGitHub())
            self.assertEqual(code, 0)
            self.assertEqual(json.loads(out), {"action": "major", "version": "158.0.8127.36"})
            self.assertIn("158.0.8127.36", pathlib.Path(summary).read_text())

    def test_endpoint_500_fails_and_names_the_endpoint(self):
        win = versions_url("win")

        class Response:
            def __init__(self, status, body):
                self.status, self.body = status, body

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

            def read(self):
                return self.body

        def opener(url, timeout):
            if url == win:
                return Response(500, b"")
            return Response(200, json.dumps(recorded_fetch(url)).encode())

        fetch = lambda url: fetch_json(url, opener=opener)  # noqa: E731
        code, out, err = run_cli(["plan"], FakeGitHub(), fetch=fetch)
        self.assertEqual(code, 1)
        self.assertEqual(out, "")
        self.assertIn(win, err)
        self.assertIn("HTTP 500", err)

    def test_schedule_prints_both_dates(self):
        code, out, _ = run_cli(["schedule", "158"], FakeGitHub())
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out), {"stableDate": "2026-11-17", "nextStableDate": "2026-12-08"})

    def test_schedule_without_next_major_fails_by_name(self):
        code, _, err = run_cli(["schedule", "161"], FakeGitHub())
        self.assertEqual(code, 1)
        self.assertIn("162", err)


class WatchIdempotencyTest(unittest.TestCase):
    passed = ["--report", EMPTY_REPORT, "--apply-check", "pass"]

    def test_second_dry_run_reports_existing_branch_and_issue_and_plans_no_build(self):
        github = FakeGitHub()
        code, out, _ = run_cli(["watch", *self.passed], github)
        self.assertEqual(code, 0)
        first = json.loads(out)
        self.assertEqual(first["branch"]["state"], "created")
        self.assertEqual(first["issue"]["state"], "opened")
        self.assertEqual(first["build"]["state"], "dispatched")

        before = list(github.mutations())
        code, out, _ = run_cli(["watch", "--dry-run", *self.passed], github)
        self.assertEqual(code, 0)
        second = json.loads(out)
        self.assertEqual(second["branch"], {
            "name": "engine-release/158.0.8127.36", "state": "exists", "sha": first["branch"]["sha"]})
        self.assertEqual(second["issue"]["title"], "Engine release 158.0.8127.36")
        self.assertEqual(second["issue"]["number"], first["issue"]["number"])
        self.assertEqual(second["build"]["state"], "exists")
        self.assertEqual(github.mutations(), before)

    def test_two_real_runs_open_one_branch_one_issue_one_build(self):
        github = FakeGitHub()
        run_cli(["watch", *self.passed], github)
        code, out, _ = run_cli(["watch", *self.passed], github)
        self.assertEqual(code, 0)
        names = [call[0] for call in github.mutations()]
        self.assertEqual(names.count("create_release_branch"), 1)
        self.assertEqual(names.count("create_issue"), 1)
        self.assertEqual(names.count("dispatch_build"), 1)
        self.assertEqual(len(github.issues), 1)
        self.assertEqual(json.loads(out)["issue"]["state"], "updated")

    def test_dry_run_on_a_fresh_repository_changes_nothing(self):
        github = FakeGitHub()
        code, out, _ = run_cli(["watch", "--dry-run", *self.passed], github)
        self.assertEqual(code, 0)
        result = json.loads(out)
        self.assertEqual(result["branch"]["state"], "would create")
        self.assertEqual(result["issue"]["state"], "would open")
        self.assertEqual(github.mutations(), [])

    def test_running_build_for_the_same_commit_is_not_dispatched_again(self):
        sha = "a" * 40
        github = FakeGitHub(branches={"158.0.8127.36": sha},
                            runs={sha: [{"databaseId": 7, "status": "in_progress"}]})
        code, out, _ = run_cli(["watch", *self.passed], github)
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["build"]["run"], 7)
        self.assertNotIn("dispatch_build", [call[0] for call in github.calls])

    def test_no_build_while_the_report_has_entries(self):
        github = FakeGitHub()
        code, out, _ = run_cli(["watch", "--report", TWO_REPORT, "--apply-check", "fail"], github)
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["build"]["state"], "not planned")
        body = github.issues[0]["body"]
        self.assertIn("content/browser/renderer_host/render_process_host_impl.cc", body)

    def test_branch_moved_since_the_apply_check_is_not_built(self):
        github = FakeGitHub(branches={"158.0.8127.36": "b" * 40})
        code, out, _ = run_cli(["watch", *self.passed, "--commit", "c" * 40], github)
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["build"]["state"], "not planned")
        self.assertNotIn("dispatch_build", [call[0] for call in github.calls])

    def test_detect_without_report_does_not_rewrite_an_existing_issue(self):
        github = FakeGitHub(
            branches={"158.0.8127.36": "d" * 40},
            issues=[{"number": 5, "title": "Engine release 158.0.8127.36", "state": "OPEN",
                     "url": "u", "body": "kept"}],
        )
        code, out, _ = run_cli(["watch"], github)
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["issue"]["state"], "exists")
        self.assertEqual(github.issues[0]["body"], "kept")

    def test_branch_push_reruns_without_a_plan(self):
        github = FakeGitHub(branches={"158.0.8127.36": "e" * 40})
        code, out, _ = run_cli(["watch", "--version", "158.0.8127.36", *self.passed], github)
        self.assertEqual(code, 0)
        result = json.loads(out)
        self.assertEqual(result["plan"], {"action": "rerun", "version": "158.0.8127.36"})
        self.assertNotIn("published_versions", [call[0] for call in github.calls])
        self.assertEqual(result["build"]["state"], "dispatched")

    def test_none_plan_touches_nothing(self):
        github = FakeGitHub(published=["158.0.8127.36"])
        code, out, _ = run_cli(["watch"], github)
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["plan"], {"action": "none"})
        self.assertEqual(github.mutations(), [])

    def test_github_output_names_the_version(self):
        with tempfile.TemporaryDirectory() as scratch:
            output = os.path.join(scratch, "output")
            with mock.patch.dict(os.environ, {"GITHUB_OUTPUT": output}):
                run_cli(["watch", "--dry-run"], FakeGitHub())
            self.assertIn("version=158.0.8127.36\n", pathlib.Path(output).read_text())


class SupersedeWatchTest(unittest.TestCase):
    def test_supersede_closes_the_old_issue_and_opens_the_new_branch(self):
        def fetch(url):
            answer = recorded_fetch(url)
            if "versions" in answer:
                platform = "linux" if "/linux/" in url else "win"
                answer["versions"].insert(0, {
                    "name": f"chrome/platforms/{platform}/channels/stable/versions/159.0.8154.40",
                    "version": "159.0.8154.40"})
            return answer

        github = FakeGitHub(
            branches={"158.0.8127.36": "f" * 40},
            issues=[{"number": 3, "title": "Engine release 158.0.8127.36", "state": "OPEN", "url": "u"}],
        )
        code, out, _ = run_cli(["watch"], github, today=datetime.date(2026, 12, 9), fetch=fetch)
        self.assertEqual(code, 0)
        result = json.loads(out)
        self.assertEqual(result["plan"]["action"], "supersede")
        self.assertEqual(result["superseded"]["state"], "closed as superseded")
        self.assertEqual(result["branch"]["name"], "engine-release/159.0.8154.40")
        self.assertIn("159.0.8154.40", github.branches)
        self.assertIn("158.0.8127.36", github.branches)


class Recorder:
    def __init__(self, outputs=None):
        self.commands = []
        self.outputs = outputs or {}

    def __call__(self, args, **kwargs):
        self.commands.append(list(args))
        key = " ".join(args[:3])
        return subprocess.CompletedProcess(args, 0, self.outputs.get(key, ""), "")


class GitHubAdapterTest(unittest.TestCase):
    def test_dispatch_is_one_build_of_every_target_at_the_branch(self):
        recorder = Recorder()
        GitHub("/repo", runner=recorder).dispatch_build("158.0.8127.36")
        self.assertEqual(recorder.commands, [[
            "gh", "workflow", "run", "engine-build.yml", "--ref", "engine-release/158.0.8127.36",
            "-f", "target=all", "-f", "version=158.0.8127.36", "-f", "run_ninja=true",
            "-f", "build_profile=release",
        ]])

    def test_runs_are_looked_up_by_commit(self):
        recorder = Recorder({"gh run list": "[]"})
        GitHub("/repo", runner=recorder).runs_for_commit("abc")
        self.assertIn("--commit", recorder.commands[0])
        self.assertIn("abc", recorder.commands[0])

    def test_branch_push_targets_only_the_release_branch(self):
        recorder = Recorder({"git rev-parse origin/main": "base\n", "git hash-object -w": "blob\n",
                             "git write-tree": "tree\n", "git commit-tree tree": "commit\n"})
        GitHub("/repo", runner=recorder).create_release_branch("158.0.8127.36")
        pushes = [cmd for cmd in recorder.commands if cmd[:2] == ["git", "push"]]
        self.assertEqual(pushes, [["git", "push", "origin", "commit:refs/heads/engine-release/158.0.8127.36"]])
        self.assertFalse([cmd for cmd in recorder.commands if cmd[:2] in (["git", "checkout"], ["git", "merge"])])

    def test_published_versions_skip_drafts_and_other_tags(self):
        rows = [{"tagName": "engine-v158.0.8127.36", "isDraft": False},
                {"tagName": "engine-v159.0.8154.40", "isDraft": True},
                {"tagName": "app-v1.0.0", "isDraft": False}]
        recorder = Recorder({"gh release list": json.dumps(rows)})
        self.assertEqual(GitHub("/repo", runner=recorder).published_versions(), ["158.0.8127.36"])

    def test_failed_command_names_the_command(self):
        def runner(args, **kwargs):
            return subprocess.CompletedProcess(args, 1, "", "HTTP 404")

        with self.assertRaises(RuntimeError) as caught:
            GitHub("/repo", runner=runner).main_chromium_tag()
        self.assertIn("git show origin/main:engine/build/CHROMIUM_TAG", str(caught.exception))


class T2SubcommandTest(unittest.TestCase):
    def test_publish_prints_every_refusal_and_exits_1(self):
        fake = types.SimpleNamespace(
            check_publish=lambda version, repo_dir, assets_dir: ["not on origin/main", "SHA256SUMS"],
            publish=mock.Mock(),
        )
        with mock.patch.dict(sys.modules, {"release_publish": fake}), tempfile.TemporaryDirectory() as d:
            code, _, err = run_cli(["publish", "158.0.8127.36", "--assets-dir", d], FakeGitHub())
        self.assertEqual(code, 1)
        self.assertIn("refused: not on origin/main", err)
        self.assertIn("refused: SHA256SUMS", err)
        fake.publish.assert_not_called()

    def test_publish_calls_publish_when_nothing_refuses(self):
        github = FakeGitHub()
        fake = types.SimpleNamespace(check_publish=lambda *args: [], publish=mock.Mock())
        with mock.patch.dict(sys.modules, {"release_publish": fake}), tempfile.TemporaryDirectory() as d:
            code, _, _ = run_cli(["publish", "158.0.8127.36", "--assets-dir", d], github)
        self.assertEqual(code, 0)
        fake.publish.assert_called_once_with("158.0.8127.36", github)

    def test_draft_release_writes_the_release_file_after_the_previous_one(self):
        seen = {}

        def draft_release_file(major, reading_a, previous_release_path):
            seen.update(major=major, reading=reading_a, previous=previous_release_path)
            return {"major": major}

        fake = types.SimpleNamespace(draft_release_file=draft_release_file)
        with mock.patch.dict(sys.modules, {"release_draft": fake}), tempfile.TemporaryDirectory() as d:
            for major in (141, 152, 160):
                pathlib.Path(d, f"chrome-{major}.json").write_text("{}")
            reading = pathlib.Path(d, "reading.json")
            reading.write_text('{"userAgent": "x"}')
            code, out, _ = run_cli(
                ["draft-release", "158", "--reading", str(reading), "--releases-dir", d], FakeGitHub())
            self.assertEqual(code, 0)
            self.assertEqual(json.loads(pathlib.Path(d, "chrome-158.json").read_text()), {"major": 158})
        self.assertEqual(seen["major"], 158)
        self.assertEqual(seen["reading"], {"userAgent": "x"})
        self.assertTrue(seen["previous"].endswith("chrome-152.json"))


if __name__ == "__main__":
    unittest.main()
