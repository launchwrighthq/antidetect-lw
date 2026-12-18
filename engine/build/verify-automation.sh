#!/usr/bin/env bash
# Prove the private automation endpoint (agent-control spec 2.2 to 2.5, 2.11,
# 2.12, checks of 3.3) on a compiled chrome. It starts the engine with a desktop
# device config, a fresh user-data-dir and --antidetect-ipc-socket, drives the
# socket with automation_client.py, and loads file:// probe pages. It prints
# PASS or FAIL per check and exits 1 at the first failure.
#
# Usage: verify-automation.sh <chrome-binary> [--headful] [--only a,b]
#        verify-automation.sh <chrome-binary> --hidden [--backend default|vulkan]
# Every run starts a private Xvfb display with openbox and a private session
# bus, and points the engines at them, so no window or file dialog reaches the
# desktop of the person at the machine. --headful runs real X11 windows on that
# private display instead of new headless. The page focus and covered window
# checks need it; new headless has no OS focus and skips them.
# --hidden runs real Wayland windows with the GPU on, on a private
# kwin_wayland --virtual screen pinned to the display GPU (hidden-display spec
# 2.2, 2.3), instead of Xvfb. It skips the checks that read X11 state.
set -euo pipefail

bin="${1:?usage: verify-automation.sh <chrome-binary> [--headful | --hidden [--backend default|vulkan]]}"
if [ ! -x "$bin" ]; then
  echo "verify-automation: binary not found or not executable: $bin" >&2
  exit 1
fi
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec python3 -I "$here/verify_automation.py" "$bin" "${@:2}"
