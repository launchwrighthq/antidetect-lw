"""Title and body of the `Engine release <version>` issue (spec 2026-11-22-engine-version-updates 2.3)."""

import json
import re

ISSUE_LABEL = "engine-release"
REPORT_FIELDS = ("file", "edit", "marker", "reason")
EXCERPT_LINES = 60
EXCERPT_CONTEXT = 2
FALLBACK_LINES = 40
# A GitHub issue body holds at most 65536 characters; the artifact keeps the full report.
MAX_ROWS = 200

_ERROR_RE = re.compile(r"\berror\b|^FAILED:", re.IGNORECASE)


class ReportError(ValueError):
    """A rebase report file the issue renderer cannot read."""


def issue_title(version):
    return f"Engine release {version}"


def branch_name(version):
    return f"engine-release/{version}"


def validate_report(data, source):
    entries = data.get("entries") if isinstance(data, dict) else data
    if not isinstance(entries, list):
        raise ReportError(f"{source}: expected a list of entries or {{\"entries\": [...]}}")
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict):
            raise ReportError(f"{source}: entry {index} is not an object")
        missing = [field for field in REPORT_FIELDS if not isinstance(entry.get(field), str)]
        if missing:
            raise ReportError(f"{source}: entry {index} lacks {', '.join(missing)}")
    return entries


def load_report(path):
    with open(path, encoding="utf-8") as handle:
        try:
            data = json.load(handle)
        except ValueError as error:
            raise ReportError(f"{path}: not JSON ({error})") from error
    return validate_report(data, path)


def compile_excerpt(text):
    """The error lines of a compile or gn log with a little context, or its tail."""
    lines = text.splitlines()
    keep = set()
    for index, line in enumerate(lines):
        if _ERROR_RE.search(line):
            keep.update(range(index, min(index + EXCERPT_CONTEXT + 1, len(lines))))
    picked = [lines[i] for i in sorted(keep)][:EXCERPT_LINES]
    if not picked:
        picked = lines[-FALLBACK_LINES:]
    return "\n".join(picked).replace("```", "'''")


def _cell(text, code=False):
    flat = " ".join(text.split()).replace("|", "\\|")
    if code and flat and "`" not in flat:
        return f"`{flat}`"
    return flat


def _status(entries, apply_check):
    if apply_check == "pass":
        return "The apply check passed on the branch head."
    if entries:
        return f"The apply check found {len(entries)} failing edits."
    if apply_check == "fail":
        return "The apply check failed outside the report (sync, brand check or gn gen)."
    return "The apply check is pending."


def _report_table(entries):
    rows = ["| File | Edit | Marker | Reason |", "|---|---|---|---|"]
    for entry in entries[:MAX_ROWS]:
        rows.append(
            f"| {_cell(entry['file'], code=True)} | {_cell(entry['edit'])} "
            f"| {_cell(entry['marker'], code=True)} | {_cell(entry['reason'])} |"
        )
    if len(entries) > MAX_ROWS:
        rows.append("")
        rows.append(f"{len(entries) - MAX_ROWS} more entries are in the `rebase-report.json` artifact.")
    return rows


def resolver_brief(version):
    branch = branch_name(version)
    return [
        "## Resolve",
        "",
        f"1. On a host with a Chromium tree, check out `{branch}` and sync the tag:"
        " `SHALLOW=1 engine/build/sync-chromium.sh`.",
        "2. Fix each anchor in `engine/build/integrate.py`, or the override in `engine/overrides/`."
        " A `patch` entry needs its patch in `engine/patches/` fixed.",
        "3. Rerun `engine/build/apply-series.sh --report rebase-report.json` and"
        " `python3 engine/build/integrate.py --report rebase-report.json` until the report is empty.",
        f"4. Push to `{branch}`. The push reruns the apply check, this report and the build.",
        "5. Land the branch with `lw-land` once the build and the checks pass."
        " The routine never merges, never pushes to `main` and never closes this issue.",
    ]


def render_issue_body(version, stable_date, previous_version, entries=None, apply_check=None,
                      compile_log=None, run_url=None):
    """Render the issue body. entries None means no report exists yet."""
    lines = [
        f"Version: `{version}`",
        f"Stable date of Chrome {version.split('.')[0]}: {stable_date}",
        f"Previous engine version (`engine/build/CHROMIUM_TAG` on `main`): `{previous_version}`",
        f"Branch: `{branch_name(version)}`",
    ]
    if run_url:
        lines.append(f"Run: {run_url}")
    lines += ["", f"Status: {_status(entries, apply_check)}", "", "## Report", ""]
    if entries is None:
        lines.append("No report yet.")
    elif not entries:
        lines.append("The report is empty: every patch and every `integrate.py` edit applied.")
    else:
        lines += _report_table(entries)
    if compile_log:
        lines += ["", "## Error excerpt", "", "```", compile_excerpt(compile_log), "```"]
    lines += [""] + resolver_brief(version)
    return "\n".join(lines) + "\n"
