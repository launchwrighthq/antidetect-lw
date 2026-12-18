#!/bin/bash
# Runs on a Linux host. L2: renders each device config, takes the core host record
# in GPU software mode (Xvfb has no GPU), and runs l2.py headful in a private
# Xvfb with openbox, a private D-Bus session and a private XDG_RUNTIME_DIR.
# Usage: HW_CHECKOUT=<checkout> run_l2.sh <chrome> <out dir> <device>...
set -euo pipefail
engine="$1"
out="$2"
shift 2
HW="${HW_CHECKOUT:?set HW_CHECKOUT to a checkout of this repository}"
export TMPDIR="${TMPDIR:-/tmp}"
runtime="$(mktemp -d "$TMPDIR/xdg-runtime-XXXXXX")"
chmod 700 "$runtime"
trap 'rm -rf "$runtime"' EXIT
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
export XDG_RUNTIME_DIR="$runtime"
mkdir -p "$out"
cd "$HW/app/core"
dbus-run-session -- node_modules/.bin/tsx "$HW/engine/build/hardware-probe/launch-plan.ts" host --engine "$engine" \
  --engine-arg --no-sandbox --engine-arg --password-store=basic --engine-arg --disable-gpu \
  --engine-arg --enable-unsafe-swiftshader > "$out/host-record-swiftshader.json"
urls=(
  https://abrahamjuliot.github.io/creepjs/
  https://browserleaks.com/javascript
  https://browserleaks.com/canvas
  https://browserleaks.com/webgl
  https://browserleaks.com/webgpu
  https://browserleaks.com/fonts
)
if [ -n "${L2_URLS:-}" ]; then read -r -a urls <<< "$L2_URLS"; fi
for device in "$@"; do
  uv run -q --directory "$HW/packages/device-catalog" python -m antidetect_device_catalog render "$device" \
    --chrome 141 --compact > "$out/$device.config.json"
  dbus-run-session -- xvfb-run -a -s "-screen 0 1920x1080x24" python3 -I "$HW/engine/build/hardware-probe/l2.py" \
    --chrome "$engine" --config "$out/$device.config.json" --host-record "$out/host-record-swiftshader.json" \
    --out-dir "$out" --label "$device" --engine-arg=--no-sandbox --engine-arg=--password-store=basic \
    --wm openbox "${urls[@]}" 2>&1 | tee "$out/$device.run.log"
done
