#!/usr/bin/env bash
# Run the real-engine cases of the automation-port spec (3.3) and of
# extension-automation D16 (CDP human input on an extension page) on a compiled
# chrome. It starts a core on 127.0.0.1:5210 (MCP on 5211, probe page on 5212)
# with a temporary data folder and the engine in a private Xvfb display, and
# drives it with stock playwright-core 1.65.1 and puppeteer-core. No window
# opens on the user's desktop. verify_cdp_port.mjs prints PASS or FAIL per case.
#
# Usage: verify-cdp-port.sh <chrome> [--device ID] [--engine-arg A]... [--only case,case]
#          [--baseline FILE] [--keep DIR]
# --baseline: the probe report of an earlier run, compared by the Off probe.
# --keep: save the core log and the probe reports in DIR.
# Exit code 1 on any failed case.
set -euo pipefail

usage="usage: verify-cdp-port.sh <chrome> [--device ID] [--engine-arg A]... [--only case,case] [--baseline FILE] [--keep DIR]"
bin="${1:?$usage}"
shift
if [ ! -x "$bin" ]; then
  echo "verify-cdp-port: binary not found or not executable: $bin" >&2
  exit 1
fi
if [ "$(uname -s)" != "Linux" ]; then
  echo "verify-cdp-port: the checks read /proc and ss, so they run on Linux only" >&2
  exit 1
fi
for tool in node python3 ss Xvfb openbox dbus-daemon; do
  if ! command -v "$tool" >/dev/null; then
    echo "verify-cdp-port: $tool is not on PATH" >&2
    exit 1
  fi
done

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd -- "$here/../.." && pwd)"
if [ ! -x "$repo/app/core/node_modules/.bin/tsx" ]; then
  echo "verify-cdp-port: $repo/app/core/node_modules/.bin/tsx is missing; run pnpm install in $repo" >&2
  exit 1
fi
for port in 5210 5211 5212; do
  if ss -ltnH "sport = :$port" | grep -q .; then
    echo "verify-cdp-port: port $port is in use; stop what holds it first" >&2
    exit 1
  fi
done

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir "$work/data"

node "$here/verify_cdp_port.mjs" --chrome "$bin" --repo "$repo" --work "$work" "$@"
