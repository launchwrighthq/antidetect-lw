#!/usr/bin/env bash
# The release check of the engine version updates spec (2.5, D9). It takes three
# readings with hardware-probe/run.py on its local header-echo server, each in a
# private Xvfb (headless Chrome reports HeadlessChrome in its brands):
#   A  real Google Chrome (google-chrome-stable, or --real-chrome PATH)
#   B  the engine with the Linux catalog device rendered at <major> and the
#      engine's full version
#   C  the engine with no device config
# release_compare.py compares them with data/releases/chrome-<major>.json.
#
# Usage: verify-release.sh <chrome> <major> [--real-chrome PATH] [--out-dir DIR] [--checks FILE]
#          [--engine-arg A]...
# --out-dir keeps the readings; --checks appends one {"check": "verify-release"} line.
# --engine-arg A: one more engine switch for the host probe and readings B and C, such as
# --no-sandbox on a host without user namespaces for the engine.
set -euo pipefail

usage="usage: verify-release.sh <chrome> <major> [--real-chrome PATH] [--out-dir DIR] [--checks FILE] [--engine-arg A]..."
bin="${1:?$usage}"
major="${2:?$usage}"
shift 2
real_chrome="google-chrome-stable"
out_dir=""
checks=""
engine_args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --real-chrome) real_chrome="$2"; shift 2 ;;
    --out-dir) out_dir="$2"; shift 2 ;;
    --checks) checks="$2"; shift 2 ;;
    --engine-arg) engine_args+=("--engine-arg=$2"); shift 2 ;;
    --engine-arg=*) engine_args+=("$1"); shift ;;
    *) echo "verify-release: unknown argument: $1" >&2; exit 1 ;;
  esac
done
if [ ! -x "$bin" ]; then
  echo "verify-release: binary not found or not executable: $bin" >&2
  exit 1
fi
if ! command -v "$real_chrome" >/dev/null; then
  echo "verify-release: $real_chrome is missing; install Google's Linux package of Chrome $major" >&2
  exit 1
fi
if ! command -v xvfb-run >/dev/null; then
  echo "verify-release: the readings need xvfb-run (apt install xvfb)" >&2
  exit 1
fi

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
probe="$here/hardware-probe"
repo="$(cd -- "$here/../.." && pwd)"
catalog="$repo/packages/device-catalog"
release="$catalog/data/releases/chrome-$major.json"
tsx="$repo/app/core/node_modules/.bin/tsx"
if [ ! -x "$tsx" ]; then
  echo "verify-release: $tsx is missing; run pnpm install in $repo" >&2
  exit 1
fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
out_dir="${out_dir:-$work}"
mkdir -p "$out_dir" "$work/fonts"

version_output="$("$bin" --version)"
engine_version="$(echo "$version_output" | grep -oE '[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+' | head -n 1)"
echo "verify-release: engine $version_output, real Chrome $("$real_chrome" --version), major $major"

private=(env -u WAYLAND_DISPLAY -u DISPLAY -u DBUS_SESSION_BUS_ADDRESS xvfb-run -a -s "-screen 0 1920x1080x24")

read_one() {
  local name="$1"
  shift
  echo "verify-release: reading $name"
  if ! "${private[@]}" python3 -I "$probe/run.py" --out "$out_dir/reading-$name.json" --headful "$@" \
      > "$work/$name.log" 2>&1; then
    echo "verify-release: reading $name failed: $(tail -n 5 "$work/$name.log")" >&2
    return 1
  fi
}

record() {
  [ -n "$checks" ] || return 0
  python3 -I - "$checks" "$1" "$2" <<'PY'
import json, sys
path, result, detail = sys.argv[1:]
row = {"check": "verify-release", "result": result}
if detail:
    row["detail"] = detail
with open(path, "a", encoding="utf-8") as handle:
    handle.write(json.dumps(row) + "\n")
PY
}

# A new major has no release file yet. Readings A and C still run, so
# release_watch.py draft-release can write the file from reading A.
if [ ! -f "$release" ]; then
  read_one a --chrome "$(command -v "$real_chrome")" --collect || true
  read_one c --chrome "$bin" --collect ${engine_args[@]+"${engine_args[@]}"} || true
  echo "verify-release: $release is missing; write it with" >&2
  echo "  python3 engine/build/release_watch.py draft-release $major --reading $out_dir/reading-a.json" >&2
  record fail "no release file chrome-$major.json"
  exit 1
fi

# One desktop Linux device of the catalog, rendered at <major>, with every
# Chrome and Chromium version set to the engine's own full version (spec D14).
device="$(python3 -I - "$catalog/data/devices" <<'PY'
import json, pathlib, sys
for path in sorted(pathlib.Path(sys.argv[1]).glob("*.json")):
    data = json.loads(path.read_text())
    if data["platform"] == "Linux" and data["class"] == "desktop" and not data.get("retired"):
        print(data["id"])
        break
else:
    sys.exit("verify-release: the catalog holds no desktop Linux device")
PY
)"
uv run -q --directory "$catalog" python -m antidetect_device_catalog render "$device" --chrome "$major" \
  --compact > "$work/rendered.json"
python3 -I - "$work/rendered.json" "$engine_version" > "$out_dir/config.json" <<'PY'
import json, sys
cfg, version = json.load(open(sys.argv[1])), sys.argv[2]
cfg["chromeVersion"] = version
for item in cfg["navigator"]["userAgentData"]["fullVersionList"]:
    if item["brand"] in ("Google Chrome", "Chromium"):
        item["version"] = version
print(json.dumps(cfg))
PY

if ! (cd "$repo/app/core" && "${private[@]}" "$tsx" "$probe/launch-plan.ts" host --engine "$bin" --mode headful \
    ${engine_args[@]+"${engine_args[@]}"}) \
  > "$work/host.json" 2> "$work/host.err"; then
  echo "verify-release: the host probe failed: $(tail -n 5 "$work/host.json" "$work/host.err")" >&2
  record fail "host probe failed"
  exit 1
fi

status=0
detail=""
if read_one a --chrome "$(command -v "$real_chrome")" --collect \
  && read_one b --chrome "$bin" --config "$out_dir/config.json" --host-record "$work/host.json" \
    --font-store "$work/fonts" ${engine_args[@]+"${engine_args[@]}"} \
  && read_one c --chrome "$bin" --collect ${engine_args[@]+"${engine_args[@]}"}; then
  if ! python3 -I "$here/release_compare.py" --a "$out_dir/reading-a.json" --b "$out_dir/reading-b.json" \
      --c "$out_dir/reading-c.json" --release "$release" --engine-version "$engine_version" \
      --chrome-version-output "$version_output" --major "$major" | tee "$work/compare.txt"; then
    status=1
    detail="$(grep -c '^mismatch:' "$work/compare.txt") mismatches"
  fi
else
  status=1
  detail="a reading failed"
fi

if [ "$status" = 0 ]; then
  record pass ""
else
  record fail "$detail"
fi
exit "$status"
