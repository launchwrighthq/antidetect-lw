#!/usr/bin/env bash
# Build one target end to end on a prepared host: sync, apply the series,
# gn gen, ninja, and sign. Pass the target name. CI runs one target per job
# (spec 2.9 step 3), so this is the per-job entry point.
#
#   build-target.sh linux-x64
#
# Input:
#   CHROMIUM_SRC   the src/ checkout to build in (required)
#
# depot_tools must be on PATH (fetch-depot-tools.sh). The first run on a fresh
# host syncs about 100 GB. Set SKIP_SYNC=1 to reuse an already synced tree.

set -euo pipefail

HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=engine/build/lib.sh
. "$HERE/lib.sh"

TARGET=${1:-}
if [ -z "$TARGET" ]; then
  echo "usage: build-target.sh <target>" >&2
  echo "targets: $(ad_target_names | tr '\n' ' ')" >&2
  exit 1
fi

ad_require_chromium_src
OS=$(ad_target_os "$TARGET")

if [ "${SKIP_SYNC:-0}" != "1" ]; then
  if [ "$OS" = "android" ]; then
    TARGET_OS_LIST=android "$HERE/sync-chromium.sh"
  else
    "$HERE/sync-chromium.sh"
  fi
fi

"$HERE/apply-series.sh"
"$HERE/gn-gen.sh" "$TARGET"
"$HERE/ninja-build.sh" "$TARGET"
"$HERE/sign.sh" "$TARGET"

echo "built and signed $TARGET"
