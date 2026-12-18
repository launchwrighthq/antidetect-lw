"""Compare one probe result with its device config and print one row per surface.

  compare.py --config FILE --result FILE --label NAME [--reference-dir DIR]

The OS reference is the research run of the claimed OS (OS_REFERENCES; for an
Android key, check.fontWidths of its OS profile), or <os-key>.json in
--reference-dir when that file exists. It gives the measured font presence,
generic-family and emoji widths. stock-widths.json replaces the
widths of a family that the research machine drew from a non-stock file. A failed
WebGL or WebGPU row reads host-fit when the deviceFit shortfalls of the device on
this host name its keys (D9). The shortfalls come from the host record of the GPU
backend that the launch used (launch.gpuBackend).
Exit code 1 on any failed row.
"""

import argparse
import json
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from checks import font_rows, navigator_rows, plugin_rows, screen_rows, voice_rows  # noqa: E402
from consistency_checks import consistency_rows  # noqa: E402
from gpu_checks import ANY_EXTENSION, NO_ADAPTER, gpu_rows  # noqa: E402
from host_signal_checks import host_signal_rows  # noqa: E402
from masking_checks import masking_rows  # noqa: E402
from platform_checks import platform_api_rows  # noqa: E402

CATALOG = HERE.parents[2] / "packages" / "device-catalog"
RESEARCH = CATALOG / "research"
OS_REFERENCES = (("windows-", "windows-laptop-rtx4090/windows-11-intel-uhd.json"),
                 ("macos-", "macos-desktop-m4/macos-26.5-apple-m4.json"))
STOCK_WIDTHS = HERE / "stock-widths.json"
SHORTFALL_KEY = re.compile(r"^(?:WebGL2?|WebGPU) (?:extension |feature |limit )?(\S+)")


def text(v, width):
    s = v if isinstance(v, str) else json.dumps(v)
    return s if len(s) <= width else s[:width - 3] + "..."


def android_reference(os_key):
    """The BrowserStack run that the OS profile names, or None and the reason."""
    profile = CATALOG / "data" / "os" / f"{os_key}.json"
    if not profile.is_file():
        return None, f"no OS profile {os_key}"
    path = (json.loads(profile.read_text()).get("check") or {}).get("fontWidths")
    if not path or not (CATALOG / path).is_file():
        return None, f"no BrowserStack run of {os_key}"
    return CATALOG / path, None


def reference_file(os_key, reference_dir):
    """The reference file, or None and the reason that the rows print."""
    if reference_dir and os_key and (Path(reference_dir) / f"{os_key}.json").is_file():
        return Path(reference_dir) / f"{os_key}.json", None
    if os_key and os_key.startswith("android-"):
        return android_reference(os_key)
    path = next((RESEARCH / path for prefix, path in OS_REFERENCES if os_key and os_key.startswith(prefix)), None)
    return path, None if path else f"no reference run of {os_key}"


def load_reference(ref_file, os_key):
    ref = json.loads(ref_file.read_text())
    if not ref_file.is_relative_to(RESEARCH):
        return ref
    # A BrowserStack file holds the probe result under "result".
    ref = ref.get("result", ref)
    widths = ref.get("fonts", {}).get("widths", {})
    for prefix, families in json.loads(STOCK_WIDTHS.read_text()).items():
        if os_key.startswith(prefix):
            widths.update({family: stock["widths"] for family, stock in families.items()})
    return ref


def shortfall_keys(fit):
    keys = set()
    for line in fit.get("shortfalls", []):
        if line == "WebGPU has no adapter on the host":
            keys.add(NO_ADAPTER)
        elif match := SHORTFALL_KEY.match(line):
            keys.add(match.group(1))
            if " extension " in line:
                keys.add(ANY_EXTENSION)
    return keys


def host_fit(row, keys):
    row_keys = row[6] if len(row) > 6 else None
    if not row_keys:
        return False
    return all(k in keys for k in row_keys) or (row[0] == "webgpu" and NO_ADAPTER in keys)


def verdict(row, fit_keys):
    _, _, want, got, kind = row[:5]
    if kind in ("nodata", "info"):
        return kind
    pred = row[5] if len(row) > 5 else None
    ok = pred(got) if pred else json.dumps(want, sort_keys=True) == json.dumps(got, sort_keys=True)
    if ok:
        return "ok"
    if kind == "accepted":
        return "accepted"
    return "hostfit" if fit_keys is not None and host_fit(row, fit_keys) else "FAIL"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", required=True)
    ap.add_argument("--result", required=True)
    ap.add_argument("--label", required=True)
    ap.add_argument("--reference-dir")
    opts = ap.parse_args()
    cfg = json.loads(Path(opts.config).read_text())
    r = json.loads(Path(opts.result).read_text())
    launch = r.get("launch", {})
    os_key, fit = launch.get("osKey"), launch.get("fit") or {"shortfalls": []}
    ref_file, no_ref = reference_file(os_key, opts.reference_dir)
    ref = load_reference(ref_file, os_key) if ref_file else None
    fit_keys = shortfall_keys(fit) if fit["shortfalls"] else None
    rows = [("launch", "config switch is ASCII (diagnostic --ascii-config: escaped)",
             "escaped" if launch.get("asciiConfig") else True, launch.get("configSwitchAscii"), "info")]
    rows += (navigator_rows(cfg, r) + screen_rows(cfg, r, launch.get("mode") == "headful") + font_rows(cfg, r, ref, no_ref)
            + gpu_rows(cfg, r) + voice_rows(cfg, r) + plugin_rows(cfg, r)
            + platform_api_rows(cfg, r) + host_signal_rows(cfg, r) + masking_rows(cfg, r)
            + consistency_rows(cfg, r))
    counts = {}
    print(f"\n### {opts.label} (OS key {os_key}, {r.get('browserVersion', {}).get('product')})")
    print(f"reference: {ref_file.relative_to(HERE.parents[2]) if ref_file else f'none ({no_ref})'}")
    backend = f" (GPU backend {launch['gpuBackend']})" if launch.get("gpuBackend") else ""
    print(f"host fit{backend}: {'backs every claim' if not fit['shortfalls'] else 'short of claims on this host (D9)'}")
    for line in fit["shortfalls"]:
        print(f"  shortfall: {line}")
    for row in rows:
        v = verdict(row, fit_keys)
        counts[v] = counts.get(v, 0) + 1
        kind = "" if row[4] == "profile" else f" [{row[4]}]"
        print(f"{v:7}| {row[0]:9}| {text(row[1], 52):52}| want {text(row[2], 60):60} | got {text(row[3], 80)}{kind}")
    print(f"=> {opts.label}: " + ", ".join(f"{k} {n}" for k, n in sorted(counts.items())))
    return 1 if counts.get("FAIL") else 0


if __name__ == "__main__":
    sys.exit(main())
