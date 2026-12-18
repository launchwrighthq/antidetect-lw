#!/usr/bin/env bash
# Fetch depot_tools, the toolchain that syncs and builds Chromium. It clones
# the official repository to DEPOT_TOOLS_DIR (default $HOME/depot_tools) and
# prints the line that adds it to PATH. Run it once per build host.

set -euo pipefail

DEPOT_TOOLS_DIR=${DEPOT_TOOLS_DIR:-"$HOME/depot_tools"}
DEPOT_TOOLS_URL="https://chromium.googlesource.com/chromium/tools/depot_tools.git"

if [ -d "$DEPOT_TOOLS_DIR/.git" ]; then
  echo "depot_tools already present at $DEPOT_TOOLS_DIR" >&2
  git -C "$DEPOT_TOOLS_DIR" pull --ff-only
else
  git clone "$DEPOT_TOOLS_URL" "$DEPOT_TOOLS_DIR"
fi

echo "depot_tools ready at $DEPOT_TOOLS_DIR"
echo "Add it to PATH for this shell:"
echo "  export PATH=\"$DEPOT_TOOLS_DIR:\$PATH\""
