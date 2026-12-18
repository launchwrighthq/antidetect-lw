#!/usr/bin/env bash
# Attaches installer files to the release app-v<shell version>-<commit> of this run's commit.
# A release holds them past the Actions artifact quota. The linux and windows jobs both call
# it, so the release may already exist. The engine release stays the latest one.
#
#   attach-app-release.sh <file> [<file> ...]
set -euo pipefail

version=$(jq -r .version app/shell/src-tauri/tauri.conf.json)
short=${GITHUB_SHA:0:7}
tag="app-v$version-$short"
if ! gh release view "$tag" >/dev/null 2>&1; then
  # The other job can create it between the check and this call.
  gh release create "$tag" --target "$GITHUB_SHA" --latest=false \
    --title "App $version ($short)" \
    --notes "Unsigned desktop installers of the Antidetect LW shell at $GITHUB_SHA (run $GITHUB_RUN_ID)." \
    || gh release view "$tag" >/dev/null
fi
gh release upload "$tag" "$@" --clobber
echo "attached to $tag: $*"
