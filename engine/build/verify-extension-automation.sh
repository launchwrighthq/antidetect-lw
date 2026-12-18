#!/usr/bin/env bash
# Prove the engine cases of extension-automation spec 3.3 on a compiled
# chrome. extension_automation_probe.py writes a probe extension to a temp
# folder, loads it with --load-extension, drives the automation socket with
# automation_client.py, and runs every engine headless. On Linux each engine
# also gets a private Xvfb display and a private session bus. It prints PASS,
# FAIL or SKIP per check and exits 1 at the first failure.
#
# Usage: verify-extension-automation.sh <chrome-binary> [--only case,case]
set -euo pipefail

bin="${1:?usage: verify-extension-automation.sh <chrome-binary> [--only case,case]}"
if [ ! -x "$bin" ]; then
  echo "verify-extension-automation: binary not found or not executable: $bin" >&2
  exit 1
fi
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# The person's desktop, Wayland socket and session bus never reach an engine.
exec env -u DISPLAY -u WAYLAND_DISPLAY -u DBUS_SESSION_BUS_ADDRESS \
  python3 -I "$here/extension_automation_probe.py" "$bin" "${@:2}"
