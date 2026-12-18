"""Pure planner of the engine release watch (spec 2026-11-22-engine-version-updates 2.2).

Inputs are already parsed: stable channel versions, the milestone schedule, today and the
git state. The result is one plan: none, major, respin or supersede.
"""

import datetime

from release_versions import SCHEDULE_URL, VersionSourceError, major_of, newest, parse_version

RESPIN_AFTER_DAYS = 7


def _by_major(versions):
    groups = {}
    for version in versions:
        groups.setdefault(major_of(version), []).append(version)
    return groups


def _qualifying_major(common_by_major, schedule, today):
    """Return (major, stable date) of the newest major whose stable date has come, or None."""
    for major in sorted(common_by_major, reverse=True):
        if major not in schedule:
            raise VersionSourceError(f"{SCHEDULE_URL}: no stable_date for major {major}")
        stable = datetime.date.fromisoformat(schedule[major])
        if stable <= today:
            return major, stable
    return None


def plan_release(linux, win, schedule, today, published, branches):
    """Plan the next routine step.

    published: versions with a published `engine-v<version>` release.
    branches: versions with an `engine-release/<version>` branch.
    """
    common_by_major = _by_major(set(linux) & set(win))
    found = _qualifying_major(common_by_major, schedule, today)
    if found is None:
        return {"action": "none"}
    major, stable = found
    tag = newest(common_by_major[major])

    published = set(published)
    open_runs = {v for v in branches if v not in published}
    newest_published_major = max((major_of(v) for v in published), default=None)
    if newest_published_major is not None and newest_published_major > major:
        return {"action": "none"}

    published_here = [v for v in published if major_of(v) == major]
    open_here = [v for v in open_runs if major_of(v) == major]

    if not published_here:
        if open_here:
            return {"action": "major", "version": newest(open_here)}
        older = [
            v for v in open_runs
            if major_of(v) < major
            and (newest_published_major is None or major_of(v) > newest_published_major)
        ]
        if older:
            return {"action": "supersede", "old": newest(older), "new": tag}
        return {"action": "major", "version": tag}

    if open_here:
        return {"action": "respin", "version": newest(open_here)}
    if len(published_here) >= 2:
        return {"action": "none"}
    respin_day = stable + datetime.timedelta(days=RESPIN_AFTER_DAYS)
    if today >= respin_day and parse_version(tag) > parse_version(newest(published_here)):
        return {"action": "respin", "version": tag}
    return {"action": "none"}


def plan_version(plan):
    """The version the routine works on for a plan, or None."""
    if plan["action"] == "supersede":
        return plan["new"]
    return plan.get("version")
