#!/usr/bin/env bash
# Check the hardware surfaces of catalog profiles on a compiled engine (spec
# D14, 2.10). It reads the host capabilities of the binary with the core's host
# probe, then for each device renders the config with the catalog command line,
# launches the engine as the core launches a profile (flags, font set and
# FONTCONFIG_FILE from hardware-probe/launch-plan.ts), runs the probe page and
# compares every surface with the config and the OS reference. Linux runs
# headless and headful in a private Xvfb display, the headful run also after a
# maximize. Other hosts run headless only. No window opens on a user desktop.
# After the devices, one synthetic case runs: a desktop config with a touch
# screen (desktop-touch-synthetic), which no catalog device has.
#
# Usage: verify-hardware.sh <chrome> [--devices id,id] [--headful-only|--headless-only]
#          [--reference-dir DIR] [--font-store DIR] [--engine-arg A]... [--ascii-config] [--keep DIR]
# --engine-arg A or --engine-arg=A: one ANTIDETECT_ENGINE_ARGS value of the core,
# for every launch. It reaches run.py as --engine-arg=A, so a value that starts
# with "--", such as --no-sandbox, is not read as an option. --ascii-config: a
# diagnostic that escapes non-ASCII characters in the config switch, unlike the
# core. Its PASS is not a D14 pass: the default run launches as the core does.
# --keep: save each config, result and row table in DIR.
# Exit code 1 on any failed row or failed run. A host-fit row does not fail.
set -euo pipefail

usage="usage: verify-hardware.sh <chrome> [--devices id,id] [--headful-only|--headless-only] [--reference-dir DIR] [--font-store DIR] [--engine-arg A]... [--ascii-config] [--keep DIR]"
bin="${1:?$usage}"
shift
if [ ! -x "$bin" ]; then
  echo "verify-hardware: binary not found or not executable: $bin" >&2
  exit 1
fi
devices="dell-xps-15-9530-win11,lenovo-legion-5-16irx9-win11,macbook-pro-14-m3-2023-macos15,imac-24-m1-2021-macos14,samsung-galaxy-s24-android14"
touch_base="dell-xps-15-9530-win11"
touch_case="desktop-touch-synthetic"
modes=(headless headful)
diagnostic=""
reference=()
run_opts=()
engine_args=()
keep=""
while [ $# -gt 0 ]; do
  case "$1" in
    --devices) devices="$2"; shift 2 ;;
    --headful-only) modes=(headful); shift ;;
    --headless-only) modes=(headless); shift ;;
    --reference-dir) reference=(--reference-dir "$2"); shift 2 ;;
    --font-store) run_opts+=(--font-store "$2"); shift 2 ;;
    --engine-arg) engine_args+=("--engine-arg=$2"); shift 2 ;;
    --engine-arg=*) engine_args+=("$1"); shift ;;
    --ascii-config) run_opts+=(--ascii-config); diagnostic=" (diagnostic --ascii-config, not the core launch)"; shift ;;
    --keep) keep="$2"; shift 2 ;;
    *) echo "verify-hardware: unknown argument: $1" >&2; exit 1 ;;
  esac
done
if [ "$(uname -s)" != "Linux" ]; then
  modes=(headless)
fi
if [[ " ${modes[*]} " == *" headful "* ]] && ! command -v xvfb-run >/dev/null; then
  echo "verify-hardware: the headful run needs xvfb-run (apt install xvfb)" >&2
  exit 1
fi

# A window manager in Xvfb makes the maximize a real one. Without one, run.py
# sets the window to the whole display instead.
wm=()
if command -v openbox >/dev/null; then
  wm=(--wm openbox)
fi

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
probe="$here/hardware-probe"
repo="$(cd -- "$here/../.." && pwd)"
catalog="$repo/packages/device-catalog"
tsx="$repo/app/core/node_modules/.bin/tsx"
if [ ! -x "$tsx" ]; then
  echo "verify-hardware: $tsx is missing; run pnpm install in $repo" >&2
  exit 1
fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "verify-hardware: engine $bin"
echo "verify-hardware: devices $devices; modes ${modes[*]}$diagnostic"
# The host record of the core (hostProbe.ts), as the app reads it for D9, with
# one entry per GPU backend: default, and vulkan on Linux. In Xvfb the
# backends draw differently from a desktop (on a Linux host, GL on SwiftShader
# and Vulkan on the NVIDIA GPU), so the headful runs take the record of a
# headful probe in an Xvfb display of the same size.
probe_host() {
  local out="$1"
  shift
  (cd "$repo/app/core" && "$@") > "$out"
  python3 -I - "$out" <<'PY'
import json, sys
rec = json.load(open(sys.argv[1]))
cap = rec["capabilities"]
if not cap:
    sys.exit(f"verify-hardware: the host probe failed: {rec['problem']}")
for name, backend in (("default", cap), ("vulkan", cap.get("vulkan"))):
    if backend is None:
        continue
    gl1, gl2, gpu = backend["webgl"] or {}, backend["webgl2"] or {}, backend["webgpu"]
    print(f"  {cap['browserVersion']}, {name} backend: WebGL MAX_TEXTURE_SIZE "
          f"{gl1.get('parameters', {}).get('MAX_TEXTURE_SIZE')}, {len(gl1.get('extensions', []))} WebGL1 and "
          f"{len(gl2.get('extensions', []))} WebGL2 extensions, WebGPU "
          + (f"{len(gpu['features'])} features, maxTextureDimension2D {gpu['limits'].get('maxTextureDimension2D')}"
             if gpu else "no adapter"))
PY
}
host_cmd=("$tsx" "$probe/launch-plan.ts" host --engine "$bin" ${engine_args[@]+"${engine_args[@]}"})
echo "verify-hardware: host record of the core probe (headless runs)"
probe_host "$work/host-headless.json" "${host_cmd[@]}"
if [[ " ${modes[*]} " == *" headful "* ]]; then
  echo "verify-hardware: host record of a headful probe in Xvfb (headful runs)"
  probe_host "$work/host-headful.json" env -u WAYLAND_DISPLAY -u DISPLAY -u DBUS_SESSION_BUS_ADDRESS \
    xvfb-run -a -s "-screen 0 1920x1080x24" "${host_cmd[@]}" --mode headful
fi

status=0
# The core renders a launch at the major of the engine that runs it (engine version updates D14).
major="$("$bin" --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+' | head -n 1 | cut -d. -f1)"
if [ -z "$major" ]; then
  echo "verify-hardware: $bin --version printed no Chromium version" >&2
  exit 1
fi
render_config() {
  uv run -q --directory "$catalog" python -m antidetect_device_catalog render "$1" --chrome "$major" --compact
}
# run_case <name> <config file>: one probe run and one row table per mode.
run_case() {
  local name="$1" config="$2" mode case_name run
  for mode in "${modes[@]}"; do
    case_name="$name-$mode"
    run=(python3 -I "$probe/run.py" --chrome "$bin" --out "$work/$case_name.result.json" --config "$config"
      --host-record "$work/host-$mode.json" --reseed "$case_name-$$-$RANDOM" ${run_opts[@]+"${run_opts[@]}"} ${engine_args[@]+"${engine_args[@]}"})
    if [ "$mode" = "headful" ]; then
      run=(env -u WAYLAND_DISPLAY -u DISPLAY -u DBUS_SESSION_BUS_ADDRESS
        xvfb-run -a -s "-screen 0 1920x1080x24" "${run[@]}" --headful --maximize --display-size 1920x1080
        ${wm[@]+"${wm[@]}"})
    fi
    if ! "${run[@]}" > "$work/$case_name.run.log" 2>&1; then
      echo
      echo "### $case_name"
      echo "FAIL   | run      | the probe run failed: $(tail -n 3 "$work/$case_name.run.log" | tr '\n' ' ')"
      echo "=> $case_name: FAIL 1" | tee "$work/$case_name.rows.txt" > /dev/null
      status=1
      continue
    fi
    if ! python3 -I "$probe/compare.py" --config "$config" --result "$work/$case_name.result.json" \
        --label "$case_name" ${reference[@]+"${reference[@]}"} | tee "$work/$case_name.rows.txt"; then
      status=1
    fi
  done
}
IFS=',' read -r -a device_list <<< "$devices"
for device in "${device_list[@]}"; do
  render_config "$device" > "$work/$device.json"
  run_case "$device" "$work/$device.json"
done
# Fingerprint-consistency spec R9: the catalog holds no desktop device with a
# touch screen, so one desktop config runs with maxTouchPoints 10.
render_config "$touch_base" | python3 -I -c '
import json, sys
cfg = json.load(sys.stdin)
cfg["navigator"]["maxTouchPoints"] = 10
print(json.dumps(cfg, separators=(",", ":")))
' > "$work/$touch_case.json"
run_case "$touch_case" "$work/$touch_case.json"

echo
echo "### summary: failed rows and the number of cases where each failed"
cat "$work"/*.rows.txt 2>/dev/null | awk -F'|' '/^FAIL/ { gsub(/ +$/, "", $3); n[$2 "|" $3]++ }
  END { for (k in n) printf "%3d | %s\n", n[k], k }' | sort -t'|' -k2,3
echo
echo "### known gap: font and emoji faces with no readable or redistributable source; these rows fail D4 and D6"
cat "$work"/*.rows.txt 2>/dev/null | awk -F'|' '/^### /{ split($0, a, " "); c = a[2] }
  /^FAIL.*known gap:/{ gsub(/ +$/, "", $3); print "  " c ":" $3 "|" $5 }'
echo
echo "### accepted gap: vendor faces the user accepted (spec A6); these rows do not fail the run"
cat "$work"/*.rows.txt 2>/dev/null | awk -F'|' '/^### /{ split($0, a, " "); c = a[2] }
  /^accepted/{ gsub(/ +$/, "", $3); print "  " c ":" $3 "|" $5 }'
echo
echo "### host fit: devices with claims this host cannot back (D9); their host-fit rows are expected, not engine failures"
cat "$work"/*.rows.txt 2>/dev/null | awk '/^### /{c=$2} /^host fit.*: short of claims/{print "  " c}'
cat "$work"/*.rows.txt 2>/dev/null | awk -F'|' '/^hostfit/ { n++ } END { printf "  %d host-fit rows in all\n", n }'
grep -h '^=> ' "$work"/*.rows.txt 2>/dev/null || true
if [ -n "$keep" ]; then
  mkdir -p "$keep"
  cp "$work"/*.json "$work"/*.rows.txt "$work"/*.run.log "$keep"/
fi
if [ "$status" -ne 0 ]; then
  echo "verify-hardware: FAIL$diagnostic"
else
  echo "verify-hardware: PASS$diagnostic"
fi
exit "$status"
