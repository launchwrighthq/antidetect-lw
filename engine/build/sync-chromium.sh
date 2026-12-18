#!/usr/bin/env bash
# Sync a Chromium checkout to the pinned tag. It clones the source, checks out
# the tag from CHROMIUM_TAG, and runs gclient sync so the dependencies and the
# hooks match that tag. depot_tools must be on PATH.
#
# Inputs:
#   CHROMIUM_SRC   the src/ checkout to create or update (required)
#   TARGET_OS_LIST gclient target_os list for cross builds, e.g. "android"
#   GCLIENT_JOBS   parallel gclient jobs (default 8); lower avoids HTTP 429
#
# The first sync of a tree needs about 100 GB and a long download.

set -euo pipefail

HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=engine/build/lib.sh
. "$HERE/lib.sh"

# sync bootstraps the checkout with fetch below, so CHROMIUM_SRC need not exist
# yet. It only has to be set. The later scripts require the directory to exist.
if [ -z "${CHROMIUM_SRC:-}" ]; then
  echo "CHROMIUM_SRC is not set. Point it at the Chromium src/ checkout." >&2
  exit 1
fi
TAG=$(ad_chromium_tag)

if ! command -v gclient >/dev/null 2>&1; then
  echo "gclient not found. Run fetch-depot-tools.sh and add it to PATH." >&2
  exit 1
fi

PARENT=$(dirname -- "$CHROMIUM_SRC")
mkdir -p "$PARENT"

# Clone src in one pass, then let gclient sync the dependencies at a limited job
# count. The default is one job per core; on a many-core host that opens dozens
# of parallel clones and the Git server answers HTTP 429 (rate limited).
JOBS=${GCLIENT_JOBS:-8}

if [ ! -d "$CHROMIUM_SRC/.git" ]; then
  if [ "${SHALLOW:-0}" = "1" ]; then
    echo "shallow-cloning Chromium src at tag $TAG into $CHROMIUM_SRC"
    git clone --depth 1 --branch "$TAG" \
      https://chromium.googlesource.com/chromium/src.git "$CHROMIUM_SRC"
  else
    echo "cloning Chromium src into $CHROMIUM_SRC (large)"
    git clone https://chromium.googlesource.com/chromium/src.git "$CHROMIUM_SRC"
  fi
fi

# A shallow clone already has the tag checked out. A full clone fetches the tag
# and checks it out.
if [ "${SHALLOW:-0}" != "1" ]; then
  echo "checking out tag $TAG"
  git -C "$CHROMIUM_SRC" fetch --tags origin
  git -C "$CHROMIUM_SRC" checkout "tags/$TAG"
fi

echo "configuring gclient for an unmanaged src at the tag"
( cd "$PARENT" && gclient config --name src --unmanaged https://chromium.googlesource.com/chromium/src.git )
if [ -n "${TARGET_OS_LIST:-}" ]; then
  echo "target_os = ['$TARGET_OS_LIST']" >>"$PARENT/.gclient"
fi

echo "syncing dependencies at $JOBS jobs"
( cd "$CHROMIUM_SRC" && gclient sync --with_branch_heads --with_tags -D --jobs "$JOBS" )

echo "Chromium at $CHROMIUM_SRC is synced to $TAG"
