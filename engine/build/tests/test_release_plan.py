"""Planner rules of spec 2026-11-22-engine-version-updates 2.2 (D1, D2, D3) on recorded answers."""

import datetime
import io
import json
import pathlib
import sys
import unittest
import urllib.error

BUILD_DIR = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BUILD_DIR))

from release_plan import plan_release  # noqa: E402
from release_versions import (  # noqa: E402
    PLATFORMS, SCHEDULE_URL, VersionSourceError, fetch_channel_versions, fetch_json,
    parse_channel_versions, parse_schedule, read_sources, versions_url,
)

FIXTURES = BUILD_DIR / "tests" / "fixtures" / "versions"
RECORDED = {
    versions_url("linux"): "linux-stable-2026-11-22.json",
    versions_url("win"): "win-stable-2026-11-22.json",
    SCHEDULE_URL: "milestone-schedule-2026-11-22.json",
}
DAY = datetime.date


def load(name):
    return json.loads((FIXTURES / name).read_text())


def recorded_fetch(url):
    """Answer as the services do: chromiumdash gives one milestone per `mstone` request."""
    base, _, query = url.partition("?mstone=")
    answer = load(RECORDED[base])
    if query:
        answer = {"mstones": [m for m in answer["mstones"] if m["mstone"] == int(query)]}
    return answer


class RecordedSources(unittest.TestCase):
    def setUp(self):
        sources = read_sources(recorded_fetch)
        self.linux, self.win, self.schedule = sources["linux"], sources["win"], sources["schedule"]

    def plan(self, today, published=(), branches=(), extra_common=()):
        linux = self.linux + list(extra_common)
        win = self.win + list(extra_common)
        return plan_release(linux, win, self.schedule, today, published, branches)


class NewMajorTest(RecordedSources):
    def test_recorded_answers_pick_158(self):
        self.assertEqual(self.plan(DAY(2026, 11, 22)), {"action": "major", "version": "158.0.8127.36"})

    def test_tag_is_newest_common_point_not_windows_only_point(self):
        self.assertIn("158.0.8127.37", self.win)
        self.assertNotIn("158.0.8127.37", self.linux)
        self.assertEqual(self.plan(DAY(2026, 11, 22))["version"], "158.0.8127.36")

    def test_first_day_of_the_major(self):
        self.assertEqual(self.plan(DAY(2026, 11, 17)), {"action": "major", "version": "158.0.8127.36"})

    def test_day_before_stable_date_does_not_pick_the_major(self):
        plan = self.plan(DAY(2026, 11, 16), published=["157.0.8103.38", "157.0.8103.78"])
        self.assertEqual(plan, {"action": "none"})

    def test_published_tag_gives_none(self):
        self.assertEqual(self.plan(DAY(2026, 11, 22), published=["158.0.8127.36"]), {"action": "none"})

    def test_open_major_branch_is_kept_when_a_newer_point_appears(self):
        plan = self.plan(DAY(2026, 11, 22), branches=["158.0.8127.36"], extra_common=["158.0.8127.60"])
        self.assertEqual(plan, {"action": "major", "version": "158.0.8127.36"})


class StableOnlyTest(RecordedSources):
    def test_windows_only_early_stable_is_not_picked(self):
        self.assertIn("159.0.8154.13", self.win)
        plan = self.plan(DAY(2026, 12, 9), published=["158.0.8127.36"])
        self.assertEqual(plan, {"action": "none"})

    def test_extended_stable_answer_is_ignored(self):
        url = versions_url("win")
        extended = parse_channel_versions(load("win-extended-2026-11-22.json"), "win", url)
        self.assertEqual(extended, [])
        plan = plan_release(self.linux, extended, self.schedule, DAY(2026, 11, 22), [], [])
        self.assertEqual(plan, {"action": "none"})

    def test_extended_entry_inside_a_stable_answer_is_dropped(self):
        answer = load("win-stable-2026-11-22.json")
        answer["versions"].insert(0, {
            "name": "chrome/platforms/win/channels/extended/versions/160.0.9000.1",
            "version": "160.0.9000.1",
        })
        versions = parse_channel_versions(answer, "win", versions_url("win"))
        self.assertNotIn("160.0.9000.1", versions)
        self.assertIn("159.0.8154.13", versions)

    def test_only_stable_endpoints_are_read(self):
        asked = []

        def fetch(url):
            asked.append(url)
            return recorded_fetch(url)

        read_sources(fetch)
        self.assertEqual(sorted({url.partition("?")[0] for url in asked}), sorted(RECORDED))
        self.assertEqual(
            sorted(url for url in asked if url.startswith(SCHEDULE_URL)),
            [f"{SCHEDULE_URL}?mstone=158", f"{SCHEDULE_URL}?mstone=159"],
        )
        for platform in PLATFORMS:
            self.assertIn("/channels/stable/versions", versions_url(platform))


class RespinTest(RecordedSources):
    def test_respin_seven_days_after_stable_date(self):
        plan = self.plan(DAY(2026, 11, 24), published=["158.0.8127.36"], extra_common=["158.0.8127.60"])
        self.assertEqual(plan, {"action": "respin", "version": "158.0.8127.60"})

    def test_no_respin_before_day_seven(self):
        plan = self.plan(DAY(2026, 11, 23), published=["158.0.8127.36"], extra_common=["158.0.8127.60"])
        self.assertEqual(plan, {"action": "none"})

    def test_at_most_one_respin_per_major(self):
        plan = self.plan(
            DAY(2026, 12, 1), published=["158.0.8127.36", "158.0.8127.60"],
            extra_common=["158.0.8127.60", "158.0.8127.80"],
        )
        self.assertEqual(plan, {"action": "none"})

    def test_open_respin_branch_is_continued(self):
        plan = self.plan(
            DAY(2026, 12, 1), published=["158.0.8127.36"], branches=["158.0.8127.36", "158.0.8127.60"],
            extra_common=["158.0.8127.60", "158.0.8127.80"],
        )
        self.assertEqual(plan, {"action": "respin", "version": "158.0.8127.60"})


class SupersedeTest(RecordedSources):
    def test_newer_major_before_the_older_publishes(self):
        plan = self.plan(DAY(2026, 12, 9), branches=["158.0.8127.36"], extra_common=["159.0.8154.40"])
        self.assertEqual(plan, {"action": "supersede", "old": "158.0.8127.36", "new": "159.0.8154.40"})

    def test_after_supersede_the_new_branch_is_the_major(self):
        plan = self.plan(
            DAY(2026, 12, 10), branches=["158.0.8127.36", "159.0.8154.40"], extra_common=["159.0.8154.40"],
        )
        self.assertEqual(plan, {"action": "major", "version": "159.0.8154.40"})

    def test_published_older_major_is_not_superseded(self):
        plan = self.plan(
            DAY(2026, 12, 9), published=["158.0.8127.36"], branches=["158.0.8127.36"],
            extra_common=["159.0.8154.40"],
        )
        self.assertEqual(plan, {"action": "major", "version": "159.0.8154.40"})


class FakeResponse:
    def __init__(self, status, body):
        self.status = status
        self._body = body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self):
        return self._body


class EndpointErrorTest(unittest.TestCase):
    def test_http_500_error_names_the_endpoint(self):
        url = versions_url("win")

        def opener(target, timeout):
            raise urllib.error.HTTPError(target, 500, "Internal Server Error", {}, io.BytesIO(b""))

        with self.assertRaises(VersionSourceError) as caught:
            fetch_json(url, opener=opener)
        self.assertIn(url, str(caught.exception))
        self.assertIn("500", str(caught.exception))

    def test_status_500_response_names_the_endpoint(self):
        with self.assertRaises(VersionSourceError) as caught:
            fetch_json(SCHEDULE_URL, opener=lambda target, timeout: FakeResponse(500, b"{}"))
        self.assertIn(SCHEDULE_URL, str(caught.exception))

    def test_non_json_answer_names_the_endpoint(self):
        with self.assertRaises(VersionSourceError) as caught:
            fetch_json(SCHEDULE_URL, opener=lambda target, timeout: FakeResponse(200, b"<html>"))
        self.assertIn(SCHEDULE_URL, str(caught.exception))

    def test_malformed_versions_answer_names_the_endpoint(self):
        url = versions_url("linux")
        for answer in ({"releases": []}, {"versions": [{"name": "x", "version": "158.0"}]}):
            with self.assertRaises(VersionSourceError) as caught:
                parse_channel_versions(answer, "linux", url)
            self.assertIn(url, str(caught.exception))

    def test_malformed_schedule_names_the_endpoint(self):
        with self.assertRaises(VersionSourceError) as caught:
            parse_schedule({"mstones": [{"mstone": 158, "stable_date": "soon"}]})
        self.assertIn(SCHEDULE_URL, str(caught.exception))

    def test_major_missing_from_schedule_fails_instead_of_guessing(self):
        schedule = {157: "2026-11-03"}
        with self.assertRaises(VersionSourceError) as caught:
            plan_release(["158.0.8127.36"], ["158.0.8127.36"], schedule, DAY(2026, 11, 22), [], [])
        self.assertIn(SCHEDULE_URL, str(caught.exception))

    def test_pages_are_followed(self):
        url = versions_url("linux")
        pages = {
            url: {"versions": [{"name": f"chrome/platforms/linux/channels/stable/versions/{v}",
                                "version": v} for v in ("158.0.8127.36",)], "nextPageToken": "p2"},
            f"{url}?pageToken=p2": {"versions": [
                {"name": "chrome/platforms/linux/channels/stable/versions/157.0.8103.78",
                 "version": "157.0.8103.78"}]},
        }
        self.assertEqual(fetch_channel_versions("linux", pages.__getitem__),
                         ["158.0.8127.36", "157.0.8103.78"])


if __name__ == "__main__":
    unittest.main()
