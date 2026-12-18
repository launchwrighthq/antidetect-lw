#!/usr/bin/env python3
"""Compare the three release readings with a release file (spec 2.5, D9).

  release_compare.py --a A.json --b B.json --c C.json --release chrome-<major>.json
                     --engine-version V --chrome-version-output TEXT --major N

Each reading is the result JSON of hardware-probe/run.py: A from real Google
Chrome, B from the engine with a rendered config, C from the engine with no
config. It prints one named mismatch per line and exits 1 when any exists.
"""

import argparse
import json
import re
import sys

CHROME_BRANDS = ("Google Chrome", "Chromium")
HEADER_BRAND = re.compile(r'"([^"]*)";v="([^"]*)"')
SCOPES = (("page", None), ("dedicated worker", "dedicatedWorker"), ("service worker", "serviceWorker"))


def page_brands(nav):
    # run.py records each brand as "Brand/version"; a brand name can hold no slash.
    return [tuple(item.rsplit("/", 1)) for item in (nav or {}).get("uaBrands") or []]


def list_brands(items):
    return [(item["brand"], item["version"]) for item in items or []]


def header_brands(value):
    return HEADER_BRAND.findall(value or "")


def grease(brands):
    for index, (brand, version) in enumerate(brands):
        if brand not in CHROME_BRANDS:
            return index, brand, version
    return None


def header(reading, name):
    seen = (reading.get("headers") or {}).get("/echo") or {}
    return next((value for key, value in seen.items() if key.lower() == name.lower()), None)


def major_of(version):
    match = re.search(r"(\d+)\.\d+\.\d+\.\d+", version or "")
    return int(match.group(1)) if match else None


def brand_mismatches(label, got, want):
    if got == want:
        return []
    if sorted(b for b, _ in got) != sorted(b for b, _ in want):
        return [f"{label} brand names: got {got} want {want}"]
    if [b for b, _ in got] != [b for b, _ in want]:
        return [f"{label} brand order: got {got} want {want}"]
    if grease(got) != grease(want):
        return [f"{label} GREASE entry: got {grease(got)} want {grease(want)}"]
    return [f"{label} brand versions: got {got} want {want}"]


def real_chrome_major(reading_a):
    for brand, version in list_brands((reading_a.get("high") or {}).get("fullVersionList")):
        if brand == "Google Chrome":
            return major_of(version)
    return major_of((reading_a.get("navigator") or {}).get("userAgent"))


def compare_real_chrome(reading_a, release, major):
    out = []
    a_major = real_chrome_major(reading_a)
    if a_major != major:
        out.append(f"A major: real Chrome is {a_major}, the check wants {major}")
    want = list_brands(release["brands"])
    out += brand_mismatches("A page", page_brands(reading_a.get("navigator")), want)
    out += brand_mismatches("A header Sec-CH-UA", header_brands(header(reading_a, "Sec-CH-UA")), want)
    got_full = grease(list_brands((reading_a.get("high") or {}).get("fullVersionList")))
    want_full = grease(list_brands(release["fullVersionList"]))
    if got_full != want_full:
        out.append(f"A fullVersionList GREASE entry: got {got_full} want {want_full}")
    return out


def expected_full_list(release, engine_version):
    return [(brand, engine_version if brand in CHROME_BRANDS else version)
            for brand, version in list_brands(release["fullVersionList"])]


def compare_scope(label, scope, release, engine_version):
    if not isinstance(scope, dict) or "error" in scope or "navigator" not in scope:
        return [f"B {label}: no reading ({(scope or {}).get('error', 'missing')})"]
    out = []
    nav = scope["navigator"]
    user_agent = release["userAgent"]["Linux"]
    if nav.get("userAgent") != user_agent:
        out.append(f"B {label} userAgent: got {nav.get('userAgent')!r} want {user_agent!r}")
    app_version = user_agent.removeprefix("Mozilla/")
    if nav.get("appVersion") != app_version:
        out.append(f"B {label} appVersion: got {nav.get('appVersion')!r} want {app_version!r}")
    out += brand_mismatches(f"B {label}", page_brands(nav), list_brands(release["brands"]))
    got_full = list_brands((scope.get("high") or {}).get("fullVersionList"))
    want_full = expected_full_list(release, engine_version)
    if got_full != want_full:
        out.append(f"B {label} fullVersionList: got {got_full} want {want_full}")
    return out


def compare_engine_config(reading_b, release, engine_version):
    out = []
    for label, key in SCOPES:
        out += compare_scope(label, reading_b if key is None else reading_b.get(key), release, engine_version)
    plugins = reading_b.get("plugins") or {}
    want_plugins = [p["name"] for p in release["plugins"]["desktop"]]
    if plugins.get("plugins") != want_plugins:
        out.append(f"B page plugins: got {plugins.get('plugins')} want {want_plugins}")
    want_mimes = [m["type"] for m in release["mimeTypes"]["desktop"]]
    if plugins.get("mimeTypes") != want_mimes:
        out.append(f"B page mimeTypes: got {plugins.get('mimeTypes')} want {want_mimes}")
    user_agent = release["userAgent"]["Linux"]
    if header(reading_b, "User-Agent") != user_agent:
        out.append(f"B headers User-Agent: got {header(reading_b, 'User-Agent')!r} want {user_agent!r}")
    out += brand_mismatches("B headers Sec-CH-UA", header_brands(header(reading_b, "Sec-CH-UA")),
                            list_brands(release["brands"]))
    got_full = header_brands(header(reading_b, "Sec-CH-UA-Full-Version-List"))
    want_full = expected_full_list(release, engine_version)
    if got_full != want_full:
        out.append(f"B headers Sec-CH-UA-Full-Version-List: got {got_full} want {want_full}")
    return out


def compare_stock_engine(reading_c, release):
    got = grease(page_brands(reading_c.get("navigator")))
    want = grease(list_brands(release["brands"]))
    if got != want:
        return [f"C GREASE entry and position: got {got} want {want}"]
    return []


def compare(reading_a, reading_b, reading_c, release, engine_version, chrome_version_output, major):
    """Return one named mismatch per failed rule of spec 2.5; an empty list passes."""
    out = []
    engine_major = major_of(chrome_version_output)
    if engine_major != major:
        out.append(f"chrome --version major: got {engine_major} ({chrome_version_output.strip()!r}) "
                   f"want {major}")
    if release.get("major") != major:
        out.append(f"release file major: got {release.get('major')} want {major}")
    out += compare_real_chrome(reading_a, release, major)
    out += compare_engine_config(reading_b, release, engine_version)
    out += compare_stock_engine(reading_c, release)
    return out


def load(path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    for name in ("a", "b", "c", "release", "engine-version", "chrome-version-output"):
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--major", type=int, required=True)
    args = parser.parse_args(argv)
    mismatches = compare(load(args.a), load(args.b), load(args.c), load(args.release), args.engine_version,
                         args.chrome_version_output, args.major)
    for line in mismatches:
        print("mismatch: " + line)
    if not mismatches:
        print(f"release check: Chrome {args.major} brands, order, GREASE and engine {args.engine_version} match")
    return 1 if mismatches else 0


if __name__ == "__main__":
    sys.exit(main())
