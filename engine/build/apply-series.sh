#!/usr/bin/env bash
# Apply the Antidetect LW patch series onto a synced Chromium checkout. It
# reads engine/patches/series in order and applies each .patch with git apply.
# It also copies the shared gn arguments into the tree so args/*.gn can import
# them. Run it after sync-chromium.sh and before gn-gen.sh.
#
# Input:
#   CHROMIUM_SRC   the src/ checkout, already at the pinned tag (required)
#
# A patch that does not apply stops the run. The fix is a rebase of the series
# onto the pinned tag (spec 2.9 step 4), not a forced apply.
#
#   apply-series.sh --report <file>
#
# applies every patch it can and writes one {"edit": "patch"} entry per refused
# patch to <file> as a JSON array, then exits 1 when any patch was refused
# (engine version updates spec 2.3). integrate.py --report appends to the file.

set -euo pipefail

HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=engine/build/lib.sh
. "$HERE/lib.sh"

REPORT=""
if [ "${1:-}" = "--report" ]; then
  REPORT="${2:?usage: apply-series.sh [--report <file>]}"
fi

ad_require_chromium_src

SERIES="$ENGINE_DIR/patches/series"
if [ ! -f "$SERIES" ]; then
  echo "missing series file: $SERIES" >&2
  exit 1
fi

# The common gn arguments import as //antidetect_args_common.gni. The per-target
# args file imports this path, so the file must sit at the Chromium src root.
cp "$ENGINE_DIR/args/common.gni" "$CHROMIUM_SRC/antidetect_args_common.gni"
echo "copied common.gni to $CHROMIUM_SRC/antidetect_args_common.gni"

refused=()
while IFS= read -r name; do
  case "$name" in
    ''|\#*) continue ;;
  esac
  patch="$ENGINE_DIR/patches/$name"
  if [ ! -f "$patch" ]; then
    echo "series names a missing patch: $patch" >&2
    exit 1
  fi
  echo "applying $name"
  if [ -z "$REPORT" ]; then
    git -C "$CHROMIUM_SRC" apply --index "$patch"
  elif ! reason=$(git -C "$CHROMIUM_SRC" apply --index "$patch" 2>&1); then
    echo "$reason" >&2
    refused+=("$name" "$reason")
  fi
done <"$SERIES"

if [ -n "$REPORT" ]; then
  python3 - "$REPORT" ${refused[@]+"${refused[@]}"} <<'PY'
import json, sys
path, pairs = sys.argv[1], sys.argv[2:]
entries = [{"file": name, "edit": "patch", "marker": "", "reason": (reason.strip().splitlines() or ["git apply refused"])[0],
            "anchor": ""} for name, reason in zip(pairs[::2], pairs[1::2])]
with open(path, "w", encoding="utf-8") as handle:
    handle.write(json.dumps(entries, indent=1) + "\n")
print("apply-series: %d refused patches, report in %s" % (len(entries), path))
sys.exit(1 if entries else 0)
PY
fi

echo "patch series applied onto $CHROMIUM_SRC"
echo "Next: complete the IMPLEMENT call-site edits named in each patch header,"
echo "then run gn-gen.sh and ninja-build.sh per target."
