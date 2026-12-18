#!/usr/bin/env bash
# Compile one target with ninja. Pass the target name. It builds the chrome
# binary in out/<target>. A build host needs many cores and about 100 GB of
# disk. A compile cache (reclient or siso) shortens a rebuild (spec 2.9).
#
#   ninja-build.sh linux-x64
#
# Input:
#   CHROMIUM_SRC   the patched src/ checkout with out/<target> generated
#   ANTIDETECT_OUT_DIR  the build folder under CHROMIUM_SRC (default out/<target>)
#   NINJA_TARGETS  the ninja targets to build (default "chrome")
#   NINJA_JOBS     the parallel job count (default: autoninja picks it)
#   NINJA_KEEP_GOING  1 compiles every unit past a failed one, so one run lists every error

set -euo pipefail

HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=engine/build/lib.sh
. "$HERE/lib.sh"

TARGET=${1:-}
if [ -z "$TARGET" ]; then
  echo "usage: ninja-build.sh <target>" >&2
  echo "targets: $(ad_target_names | tr '\n' ' ')" >&2
  exit 1
fi

ad_require_chromium_src
ad_target_os "$TARGET" >/dev/null

OUT_DIR="${ANTIDETECT_OUT_DIR:-out/$TARGET}"
if [ ! -f "$CHROMIUM_SRC/$OUT_DIR/build.ninja" ]; then
  echo "no build.ninja in $CHROMIUM_SRC/$OUT_DIR. Run gn-gen.sh $TARGET first." >&2
  exit 1
fi

NINJA_TARGETS=${NINJA_TARGETS:-chrome}
echo "building $NINJA_TARGETS for $TARGET"
JOBS=()
if [ -n "${NINJA_JOBS:-}" ]; then
  JOBS=(-j "$NINJA_JOBS")
fi
if [ "${NINJA_KEEP_GOING:-0}" = "1" ]; then
  JOBS+=(-k 0)
fi
( cd "$CHROMIUM_SRC" && autoninja -C "$OUT_DIR" ${JOBS[@]+"${JOBS[@]}"} $NINJA_TARGETS )
echo "ninja build done for $TARGET in $CHROMIUM_SRC/$OUT_DIR"
