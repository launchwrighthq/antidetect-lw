#!/usr/bin/env bash
# Prove the user-extension rows of the profile-extensions spec (R2, D9, D10,
# R12, D13, R18 to R21) and the live_load case of the extensions-marketplace
# spec (D6, R10) on a compiled chrome. It loads the MV3 fixture of
# fixtures/user-extension/ with --load-extension into temp profiles, drives
# the automation socket with automation_client.py, and runs every engine on a
# private Xvfb display with a private session bus. It prints PASS or FAIL per
# check and exits 1 at the first failure. The r19 check saves a screenshot
# that a person reads at live case L2.
#
# Usage: verify-user-extensions.sh <chrome-binary> [--shot-dir <dir>]
set -euo pipefail

bin="${1:?usage: verify-user-extensions.sh <chrome-binary> [--shot-dir <dir>]}"
if [ ! -x "$bin" ]; then
  echo "verify-user-extensions: binary not found or not executable: $bin" >&2
  exit 1
fi
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec python3 -I "$here/user_extensions_probe.py" "$bin" "${@:2}"
