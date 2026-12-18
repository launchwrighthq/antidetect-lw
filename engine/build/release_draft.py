"""Draft a device-catalog release file for a new Chrome major (spec 2.5).

draft_release_file() takes reading A (the hardware-probe/run.py result of real
Google Chrome on Linux) and the previous release file. The brands, the
fullVersionList and the Linux user agent are measured. The other user agents
and the plugin lists are inferred from the previous file, and `source` says so.
`stableDate` is the day of the measurement (device-catalog spec 2.11).
release_watch.py draft-release writes the result to
packages/device-catalog/data/releases/chrome-<major>.json.
"""

import datetime
import json
import re

INFERRED_PLATFORMS = ("Windows", "macOS", "Android")
PLATFORMS = ("Windows", "macOS", "Linux", "Android")


def measured_brands(reading_a):
    items = (reading_a.get("navigator") or {}).get("uaBrands") or []
    pairs = [item.rsplit("/", 1) for item in items]
    return [{"brand": brand, "version": version} for brand, version in pairs]


def measured_full_list(reading_a):
    items = (reading_a.get("high") or {}).get("fullVersionList") or []
    return [{"brand": item["brand"], "version": item["version"]} for item in items]


def chrome_full_version(full_list):
    for item in full_list:
        if item["brand"] == "Google Chrome":
            return item["version"]
    return None


def grease_text(brands, full_list):
    grease = [b for b in brands if b["brand"] not in ("Google Chrome", "Chromium")]
    full = [b for b in full_list if b["brand"] not in ("Google Chrome", "Chromium")]
    if not grease or not full:
        return "no GREASE entry"
    return f"{grease[0]['brand']} {grease[0]['version']} with {full[0]['version']} in fullVersionList"


def with_major(user_agent, major):
    return re.sub(r"Chrome/\d+\.0\.0\.0", f"Chrome/{major}.0.0.0", user_agent)


def draft_release_file(major, reading_a, previous_release_path, measured_on=None):
    """Return the release file of `major` in the shape of chrome-152.json."""
    with open(previous_release_path, encoding="utf-8") as handle:
        previous = json.load(handle)
    brands = measured_brands(reading_a)
    full_list = measured_full_list(reading_a)
    full_version = chrome_full_version(full_list)
    linux_ua = (reading_a.get("navigator") or {}).get("userAgent")
    if not brands or not full_version or not linux_ua:
        raise ValueError("reading A lacks the brands, the Google Chrome fullVersionList entry or the user agent")
    if int(full_version.split(".")[0]) != major:
        raise ValueError(f"reading A is Chrome {full_version}, the draft wants major {major}")
    if "HeadlessChrome" in linux_ua:
        raise ValueError("reading A comes from headless Chrome: " + linux_ua)
    day = measured_on or datetime.date.today().isoformat()
    user_agent = {p: with_major(previous["userAgent"][p], major) for p in INFERRED_PLATFORMS}
    user_agent["Linux"] = linux_ua
    previous_major = previous["major"]
    source = (
        f"Measured on {day} from google-chrome-stable {full_version} on the Linux CI runner"
        f" (engine/build/verify-release.sh reading A): the brand order "
        f"{', '.join(b['brand'] for b in brands)}, the GREASE entry {grease_text(brands, full_list)},"
        f" the fullVersionList and the Linux user agent. Inferred: the Windows, macOS and Android user"
        f" agents are the Chrome {previous_major} templates with Chrome/{major}.0.0.0, and the plugins and"
        f" mimeTypes are copied from chrome-{previous_major}.json. impersonate is null on every platform"
        f" until curl_cffi names a target for Chrome {major}. stableDate is the day of the measurement:"
        f" stable Chrome {major} ran on that day (device-catalog spec 2.11)."
    )
    return {
        "major": major,
        "fullVersion": full_version,
        "stableDate": day,
        "brands": brands,
        "fullVersionList": full_list,
        "userAgent": {p: user_agent[p] for p in PLATFORMS},
        "plugins": previous["plugins"],
        "mimeTypes": previous["mimeTypes"],
        "impersonate": {p: None for p in PLATFORMS},
        "source": source,
    }
