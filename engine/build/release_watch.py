#!/usr/bin/env python3
"""Engine release watch CLI (spec 2026-11-22-engine-version-updates 2.2, 2.3, 2.5, 2.6).

Subcommands: plan, watch, issue-body, schedule, draft-release, publish.
`watch` never merges, never pushes to main and never closes an issue of its own version.
"""

import argparse
import datetime
import json
import os
import pathlib
import sys
import tempfile

from release_github import CommandError, GitHub, TAG_FILE
from release_issue import ReportError, branch_name, issue_title, load_report, render_issue_body
from release_plan import plan_release, plan_version
from release_versions import (
    VersionSourceError, fetch_json, fetch_schedule, is_version, major_of, read_sources,
    schedule_dates,
)

REPO_DIR = pathlib.Path(__file__).resolve().parents[2]
RELEASES_DIR = REPO_DIR / "packages" / "device-catalog" / "data" / "releases"


def compute_plan(github, fetch, today):
    sources = read_sources(fetch)
    plan = plan_release(
        sources["linux"], sources["win"], sources["schedule"], today,
        github.published_versions(), github.release_branches(),
    )
    return plan, sources["schedule"]


def _supersede(github, old, new, dry_run):
    found = github.find_issue(issue_title(old))
    if found is None or found["state"] != "OPEN":
        return {"title": issue_title(old), "state": "none open"}
    if dry_run:
        return {"title": found["title"], "number": found["number"], "state": "would close"}
    github.close_issue(found["number"], (
        f"Superseded by {new}: a newer major qualified before {old} published. "
        f"The branch `{branch_name(old)}` stays for reference."
    ))
    return {"title": found["title"], "number": found["number"], "state": "closed as superseded"}


def _branch(github, version, dry_run):
    name = branch_name(version)
    sha = github.release_branches().get(version)
    if sha:
        return {"name": name, "state": "exists", "sha": sha}
    if dry_run:
        return {"name": name, "state": "would create", "sha": None}
    return {"name": name, "state": "created", "sha": github.create_release_branch(version)}


def _issue(github, version, body, update, dry_run):
    title = issue_title(version)
    found = github.find_issue(title)
    if found is None:
        if dry_run:
            return {"title": title, "state": "would open"}
        created = github.create_issue(title, body)
        return {"title": title, "number": created["number"], "url": created["url"], "state": "opened"}
    result = {"title": title, "number": found["number"], "url": found["url"], "state": "exists"}
    if update:
        result["state"] = "would update" if dry_run else "updated"
        if not dry_run:
            github.edit_issue(found["number"], body)
    return result


def _build(github, version, sha, entries, apply_check, commit, dry_run):
    if apply_check != "pass" or entries:
        return {"state": "not planned", "reason": "the apply check has not passed"}
    if sha is None:
        return {"state": "not planned", "reason": "the branch does not exist yet"}
    if commit and commit != sha:
        return {"state": "not planned", "reason": f"the branch moved from {commit} to {sha}"}
    runs = github.runs_for_commit(sha)
    if runs:
        return {"state": "exists", "sha": sha, "run": runs[0]["databaseId"],
                "reason": f"{len(runs)} engine-build run(s) exist for {sha}"}
    if dry_run:
        return {"state": "would dispatch", "sha": sha}
    github.dispatch_build(version)
    return {"state": "dispatched", "sha": sha}


def run_watch(github, fetch, today, version=None, dry_run=False, report=None, apply_check=None,
              compile_log=None, commit=None, run_url=None):
    """Plan, then find or create the branch, the issue and the build of one version."""
    if version is None:
        plan, schedule = compute_plan(github, fetch, today)
    else:
        if not is_version(version):
            raise ValueError(f"--version {version!r} is not a Chrome version")
        plan = {"action": "rerun", "version": version}
        schedule = fetch_schedule([major_of(version)], fetch)
    result = {"plan": plan, "dryRun": dry_run}
    version = plan_version(plan)
    if version is None:
        return result
    if plan["action"] == "supersede":
        result["superseded"] = _supersede(github, plan["old"], version, dry_run)

    github.fetch_main()
    entries = load_report(report) if report else None
    body = render_issue_body(
        version, schedule_dates(schedule, major_of(version))["stableDate"],
        github.main_chromium_tag(), entries, apply_check, compile_log, run_url,
    )
    branch = _branch(github, version, dry_run)
    result["branch"] = branch
    result["issue"] = _issue(github, version, body, report is not None or apply_check, dry_run)
    result["build"] = _build(github, version, branch["sha"], entries, apply_check, commit, dry_run)
    return result


def _append_env_file(variable, text):
    path = os.environ.get(variable)
    if path:
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(text)


def _run_url():
    keys = ("GITHUB_SERVER_URL", "GITHUB_REPOSITORY", "GITHUB_RUN_ID")
    if all(os.environ.get(key) for key in keys):
        server, repo, run_id = (os.environ[key] for key in keys)
        return f"{server}/{repo}/actions/runs/{run_id}"
    return None


def _read_text(path):
    return pathlib.Path(path).read_text(encoding="utf-8", errors="replace") if path else None


def _previous_release(major, releases_dir):
    olders = []
    for path in pathlib.Path(releases_dir).glob("chrome-*.json"):
        number = path.stem[len("chrome-"):]
        if number.isdigit() and int(number) < major:
            olders.append((int(number), path))
    if not olders:
        raise ValueError(f"{releases_dir}: no release file older than chrome-{major}.json")
    return str(max(olders)[1])


def cmd_plan(args, ctx):
    plan, _ = compute_plan(ctx["github"], ctx["fetch"], ctx["today"])
    text = json.dumps(plan)
    print(text, file=ctx["out"])
    _append_env_file("GITHUB_STEP_SUMMARY", f"Engine release plan: `{text}`\n")
    return 0


def cmd_watch(args, ctx):
    result = run_watch(
        ctx["github"], ctx["fetch"], ctx["today"], version=args.version, dry_run=args.dry_run,
        report=args.report, apply_check=args.apply_check, compile_log=_read_text(args.compile_log),
        commit=args.commit, run_url=_run_url(),
    )
    text = json.dumps(result, indent=2)
    print(text, file=ctx["out"])
    _append_env_file("GITHUB_STEP_SUMMARY", f"Engine release watch\n\n```json\n{text}\n```\n")
    version = plan_version(result["plan"]) or ""
    _append_env_file("GITHUB_OUTPUT", f"version={version}\nbranch={branch_name(version) if version else ''}\n")
    return 0


def cmd_issue_body(args, ctx):
    version = args.version or (REPO_DIR / TAG_FILE).read_text(encoding="utf-8").strip()
    github = ctx["github"]
    github.fetch_main()
    major = major_of(version)
    dates = schedule_dates(fetch_schedule([major], ctx["fetch"]), major)
    body = render_issue_body(
        version, dates["stableDate"], github.main_chromium_tag(), load_report(args.report),
        args.apply_check, _read_text(args.compile_log), _run_url(),
    )
    ctx["out"].write(body)
    return 0


def cmd_schedule(args, ctx):
    dates = schedule_dates(fetch_schedule([args.major], ctx["fetch"]), args.major)
    print(json.dumps(dates), file=ctx["out"])
    return 0


def cmd_draft_release(args, ctx):
    import release_draft

    with open(args.reading, encoding="utf-8") as handle:
        reading_a = json.load(handle)
    previous = _previous_release(args.major, args.releases_dir)
    release = release_draft.draft_release_file(args.major, reading_a, previous)
    target = pathlib.Path(args.releases_dir) / f"chrome-{args.major}.json"
    target.write_text(json.dumps(release, indent=2) + "\n", encoding="utf-8")
    print(str(target), file=ctx["out"])
    return 0


def cmd_publish(args, ctx):
    import release_publish

    github = ctx["github"]
    with tempfile.TemporaryDirectory() as scratch:
        assets_dir = args.assets_dir
        if assets_dir is None:
            assets_dir = scratch
            github.download_release(args.version, assets_dir)
        refusals = release_publish.check_publish(args.version, str(REPO_DIR), assets_dir)
    for refusal in refusals:
        print(f"refused: {refusal}", file=ctx["err"])
    if refusals:
        return 1
    release_publish.publish(args.version, github)
    print(f"published engine-v{args.version}", file=ctx["out"])
    return 0


def build_parser():
    parser = argparse.ArgumentParser(prog="release_watch.py", description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("plan", help="print the plan JSON").set_defaults(handler=cmd_plan)

    watch = sub.add_parser("watch", help="plan, then find or create the branch, issue and build")
    watch.add_argument("--dry-run", action="store_true")
    watch.add_argument("--version", help="work on this version (a push to its branch); no plan")
    watch.add_argument("--report", help="rebase-report.json of the apply check")
    watch.add_argument("--apply-check", choices=("pass", "fail"))
    watch.add_argument("--compile-log", help="log whose error lines go in the issue")
    watch.add_argument("--commit", help="the commit the apply check ran on")
    watch.set_defaults(handler=cmd_watch)

    body = sub.add_parser("issue-body", help="print the issue body for a report")
    body.add_argument("report")
    body.add_argument("--compile-log")
    body.add_argument("--version", help=f"default: {TAG_FILE} of this checkout")
    body.add_argument("--apply-check", choices=("pass", "fail"))
    body.set_defaults(handler=cmd_issue_body)

    schedule = sub.add_parser("schedule", help="print the stable dates of a major")
    schedule.add_argument("major", type=int)
    schedule.set_defaults(handler=cmd_schedule)

    draft = sub.add_parser("draft-release", help="write the release file of a major")
    draft.add_argument("major", type=int)
    draft.add_argument("--reading", required=True, help="reading A JSON of verify-release.sh")
    draft.add_argument("--releases-dir", default=str(RELEASES_DIR))
    draft.set_defaults(handler=cmd_draft_release)

    publish = sub.add_parser("publish", help="turn the draft release final")
    publish.add_argument("version")
    publish.add_argument("--assets-dir", help="default: download the draft assets")
    publish.set_defaults(handler=cmd_publish)
    return parser


def main(argv=None, fetch=fetch_json, github=None, today=None, out=sys.stdout, err=sys.stderr):
    args = build_parser().parse_args(argv)
    ctx = {
        "fetch": fetch,
        "github": github or GitHub(str(REPO_DIR)),
        "today": today or datetime.datetime.now(datetime.timezone.utc).date(),
        "out": out,
        "err": err,
    }
    try:
        return args.handler(args, ctx)
    except (VersionSourceError, CommandError, ReportError, ValueError, OSError) as error:
        print(f"release_watch.py {args.command}: {error}", file=err)
        return 1


if __name__ == "__main__":
    sys.exit(main())
