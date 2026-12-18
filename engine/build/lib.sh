# Shared helpers for the engine build scripts. Source it, do not run it.
# It resolves the engine tree, reads the pinned Chromium tag, and maps a
# target name to its OS, CPU and gn args file. Every build script reads one
# target name from this list, so the scripts cannot disagree on the matrix.

# shellcheck shell=bash

set -euo pipefail

ad_engine_dir() {
  # The engine/ tree holds args/, patches/ and build/. This file lives in build/.
  local here
  here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
  cd -- "$here/.." && pwd
}

ENGINE_DIR=${ENGINE_DIR:-$(ad_engine_dir)}

ad_chromium_tag() {
  # The one fact the whole product pins to (spec 2.9). Read, never guessed.
  local tag_file="$ENGINE_DIR/build/CHROMIUM_TAG"
  if [ ! -f "$tag_file" ]; then
    echo "missing $tag_file" >&2
    return 1
  fi
  tr -d '[:space:]' <"$tag_file"
}

# The build matrix of spec decision D14, in build order. Each row is
# "name os cpu". The args file is args/<name>.gn.
AD_TARGETS="
linux-x64 linux x64
linux-arm64 linux arm64
win-x64 win x64
mac-arm64 mac arm64
win-arm64 win arm64
android-arm64 android arm64
"

ad_target_names() {
  echo "$AD_TARGETS" | awk 'NF {print $1}'
}

ad_target_field() {
  # ad_target_field <name> <1=os|2=cpu>. Prints the field or fails on an
  # unknown target, so a typo stops the build instead of building the wrong CPU.
  local want="$1" field="$2"
  local row
  row=$(echo "$AD_TARGETS" | awk -v t="$want" '$1==t {print; exit}')
  if [ -z "$row" ]; then
    echo "unknown target: $want" >&2
    echo "known targets: $(ad_target_names | tr '\n' ' ')" >&2
    return 1
  fi
  echo "$row" | awk -v f="$field" '{print $(f+1)}'
}

ad_target_os() { ad_target_field "$1" 1; }
ad_target_cpu() { ad_target_field "$1" 2; }

ad_args_file() {
  local name="$1"
  echo "$ENGINE_DIR/args/$name.gn"
}

ad_require_chromium_src() {
  # The build scripts never guess where the Chromium checkout lives. The build
  # host sets CHROMIUM_SRC. A missing value stops the build with the fix named.
  if [ -z "${CHROMIUM_SRC:-}" ]; then
    echo "CHROMIUM_SRC is not set. Point it at the Chromium src/ checkout." >&2
    return 1
  fi
  if [ ! -d "$CHROMIUM_SRC" ]; then
    echo "CHROMIUM_SRC does not exist: $CHROMIUM_SRC" >&2
    return 1
  fi
}
