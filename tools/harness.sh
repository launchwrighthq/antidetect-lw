#!/bin/sh
# Install the agent harness (https://github.com/launchwrighthq/agent-harness) at the pinned release.
# The release goes to .claude/agent-harness/; its lock.json records each file. Change TAG to update.
# Usage: sh tools/harness.sh [tag]
set -eu
TAG="${1:-v0.2.3}"
ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
curl -fsSL "https://github.com/launchwrighthq/agent-harness/archive/refs/tags/$TAG.tar.gz" | tar -xz -C "$TMP" --strip-components=1
cd "$ROOT"
python3 "$TMP/bin/ah" install --project
python3 .claude/agent-harness/bin/ah check
