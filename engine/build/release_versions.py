"""Chrome version numbers and the two public version services the release watch reads.

Only the stable channel endpoints exist here (spec 2026-11-22-engine-version-updates D1).
A failed or malformed answer raises VersionSourceError with the endpoint named.
"""

import json
import re
import urllib.error
import urllib.parse
import urllib.request

VERSIONS_URL = (
    "https://versionhistory.googleapis.com/v1/chrome/platforms/{platform}/channels/stable/versions"
)
SCHEDULE_URL = "https://chromiumdash.appspot.com/fetch_milestone_schedule"
PLATFORMS = ("linux", "win")
# chromiumdash answers one milestone per request (read 2026-12-11), so the watch asks for the
# newest majors that both channels list, and for the major after each.
SCHEDULE_MAJORS = 3
FETCH_TIMEOUT_SECONDS = 30
MAX_PAGES = 50

_VERSION_RE = re.compile(r"^\d+\.\d+\.\d+\.\d+$")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}")


class VersionSourceError(RuntimeError):
    """A version service answered with an error or with data the watch cannot read."""


def parse_version(text):
    if not isinstance(text, str) or not _VERSION_RE.match(text):
        raise ValueError(f"not a Chrome version: {text!r}")
    return tuple(int(part) for part in text.split("."))


def major_of(text):
    return parse_version(text)[0]


def newest(versions):
    return max(versions, key=parse_version)


def is_version(text):
    return isinstance(text, str) and bool(_VERSION_RE.match(text))


def versions_url(platform):
    if platform not in PLATFORMS:
        raise ValueError(f"unknown platform {platform!r}, expected one of {PLATFORMS}")
    return VERSIONS_URL.format(platform=platform)


def fetch_json(url, opener=urllib.request.urlopen):
    try:
        with opener(url, timeout=FETCH_TIMEOUT_SECONDS) as response:
            status = getattr(response, "status", 200)
            body = response.read()
    except urllib.error.HTTPError as error:
        raise VersionSourceError(f"{url}: HTTP {error.code}") from error
    except urllib.error.URLError as error:
        raise VersionSourceError(f"{url}: {error.reason}") from error
    if status != 200:
        raise VersionSourceError(f"{url}: HTTP {status}")
    try:
        return json.loads(body)
    except ValueError as error:
        raise VersionSourceError(f"{url}: answer is not JSON ({error})") from error


def parse_channel_versions(answer, platform, url):
    """Return the version strings of one stable channel answer page.

    An entry whose `name` names another channel (extended, beta) is dropped.
    """
    if not isinstance(answer, dict) or not isinstance(answer.get("versions"), list):
        raise VersionSourceError(f"{url}: answer has no 'versions' list")
    stable_prefix = f"chrome/platforms/{platform}/channels/stable/versions/"
    found = []
    for index, entry in enumerate(answer["versions"]):
        if not isinstance(entry, dict):
            raise VersionSourceError(f"{url}: versions[{index}] is not an object")
        version = entry.get("version")
        if not is_version(version):
            raise VersionSourceError(f"{url}: versions[{index}].version {version!r} is malformed")
        name = entry.get("name")
        if not isinstance(name, str):
            raise VersionSourceError(f"{url}: versions[{index}] has no name")
        if name.startswith(stable_prefix):
            found.append(version)
    return found


def fetch_channel_versions(platform, fetch=fetch_json):
    url = versions_url(platform)
    versions = []
    page_url = url
    for _ in range(MAX_PAGES):
        answer = fetch(page_url)
        versions.extend(parse_channel_versions(answer, platform, url))
        token = answer.get("nextPageToken")
        if not token:
            return versions
        page_url = f"{url}?{urllib.parse.urlencode({'pageToken': token})}"
    raise VersionSourceError(f"{url}: more than {MAX_PAGES} pages")


def parse_schedule(answer, url=SCHEDULE_URL):
    """Return {major: "YYYY-MM-DD"} from a chromiumdash milestone schedule answer."""
    if not isinstance(answer, dict) or not isinstance(answer.get("mstones"), list):
        raise VersionSourceError(f"{url}: answer has no 'mstones' list")
    dates = {}
    for index, entry in enumerate(answer["mstones"]):
        if not isinstance(entry, dict):
            raise VersionSourceError(f"{url}: mstones[{index}] is not an object")
        major = entry.get("mstone")
        stable = entry.get("stable_date")
        if not isinstance(major, int) or isinstance(major, bool):
            raise VersionSourceError(f"{url}: mstones[{index}].mstone {major!r} is malformed")
        if not isinstance(stable, str) or not _DATE_RE.match(stable):
            raise VersionSourceError(f"{url}: mstones[{index}].stable_date {stable!r} is malformed")
        dates[major] = stable[:10]
    return dates


def schedule_url(major):
    return f"{SCHEDULE_URL}?{urllib.parse.urlencode({'mstone': major})}"


def fetch_schedule(majors, fetch=fetch_json):
    """Return {major: "YYYY-MM-DD"} for each given major and the major after it."""
    dates = {}
    for major in sorted({m for major in majors for m in (major, major + 1)}):
        url = schedule_url(major)
        dates.update(parse_schedule(fetch(url), url))
    return dates


def read_sources(fetch=fetch_json):
    """Read both stable channels and the milestone schedule of the newest common majors."""
    linux = fetch_channel_versions("linux", fetch)
    win = fetch_channel_versions("win", fetch)
    common = sorted({major_of(v) for v in set(linux) & set(win)}, reverse=True)
    return {
        "linux": linux,
        "win": win,
        "schedule": fetch_schedule(common[:SCHEDULE_MAJORS], fetch),
    }


def schedule_dates(schedule, major):
    """Return the stable date of a major and of the major after it."""
    missing = [m for m in (major, major + 1) if m not in schedule]
    if missing:
        raise VersionSourceError(
            f"{SCHEDULE_URL}: no stable_date for major {', '.join(str(m) for m in missing)}"
        )
    return {"stableDate": schedule[major], "nextStableDate": schedule[major + 1]}
