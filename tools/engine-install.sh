#!/usr/bin/env bash
# Install one published engine into the engine store (engine version updates spec 2.7, D11).
#
#   engine-install.sh <version|latest> [--target <target>] [--data-dir <dir>] [--port <port>]
#                     [--assets-dir <dir>]
#
# It downloads the release engine-v<version> with gh, or copies its files from --assets-dir
# (the tarball, SHA256SUMS and engine-<target>.json), checks the tarball against
# SHA256SUMS, unpacks it into <store>/<version>.partial/ and renames that to
# <store>/<version>/. The store is $ANTIDETECT_ENGINE_DIR, or <data-dir>/engines
# (default data dir ~/.antidetect-lw). A core on 127.0.0.1:<port> (default 4765)
# then rescans the store. ANTIDETECT_ENGINE_REPO names the repository.
set -euo pipefail

usage="usage: engine-install.sh <version|latest> [--target <target>] [--data-dir <dir>] [--port <port>] [--assets-dir <dir>]"
want="${1:?$usage}"
shift
target=""
data_dir="${ANTIDETECT_DATA_DIR:-$HOME/.antidetect-lw}"
port=4765
assets_dir=""
repo="${ANTIDETECT_ENGINE_REPO:-launchwrighthq/antidetect-lw}"
while [ $# -gt 0 ]; do
  case "$1" in
    --target) target="${2:?$usage}"; shift 2 ;;
    --data-dir) data_dir="${2:?$usage}"; shift 2 ;;
    --port) port="${2:?$usage}"; shift 2 ;;
    --assets-dir) assets_dir="${2:?$usage}"; shift 2 ;;
    *) echo "engine-install: unknown argument: $1" >&2; echo "$usage" >&2; exit 1 ;;
  esac
done

if [ -z "$target" ]; then
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) target=linux-x64 ;;
    Linux-aarch64) target=linux-arm64 ;;
    Darwin-arm64) target=mac-arm64 ;;
    *) echo "engine-install: no default target for $(uname -s) $(uname -m); pass --target" >&2; exit 1 ;;
  esac
fi

if [ "$want" = "latest" ]; then
  want=$(gh release list -R "$repo" --exclude-drafts --exclude-pre-releases --limit 200 \
    --json tagName --jq '.[].tagName' | sed -n 's/^engine-v//p' | sort -V | tail -n 1)
  if [ -z "$want" ]; then
    echo "engine-install: $repo has no published engine-v release" >&2
    exit 1
  fi
fi
if ! [[ "$want" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "engine-install: $want is not a full Chromium version such as 158.0.8127.36" >&2
  exit 1
fi

store="${ANTIDETECT_ENGINE_DIR:-$data_dir/engines}"
final="$store/$want"
partial="$store/$want.partial"
tarball="antidetect-engine-$want-$target.tar.gz"
if [ -d "$final" ]; then
  echo "engine-install: $want is already installed in $final"
  exit 0
fi

work="$(mktemp -d)"
cleanup() {
  rm -rf "$work"
  rm -rf "${partial:?}"
}
trap cleanup EXIT

if [ -n "$assets_dir" ]; then
  echo "engine-install: copying engine-v$want ($target) from $assets_dir"
  cp "$assets_dir/$tarball" "$assets_dir/SHA256SUMS" "$assets_dir/engine-$target.json" "$work/"
else
  echo "engine-install: downloading engine-v$want ($target) from $repo"
  gh release download "engine-v$want" -R "$repo" -D "$work" \
    -p "$tarball" -p SHA256SUMS -p "engine-$target.json"
fi

expected=$(awk -v name="$tarball" '{ n = $2; sub(/^\*/, "", n) } n == name { print $1 }' "$work/SHA256SUMS")
if [ -z "$expected" ]; then
  echo "engine-install: SHA256SUMS has no line for $tarball" >&2
  exit 1
fi
if command -v sha256sum >/dev/null; then
  actual=$(sha256sum "$work/$tarball" | awk '{ print $1 }')
else
  actual=$(shasum -a 256 "$work/$tarball" | awk '{ print $1 }')
fi
if [ "$actual" != "$expected" ]; then
  echo "engine-install: checksum mismatch for $tarball" >&2
  echo "  SHA256SUMS: $expected" >&2
  echo "  download:   $actual" >&2
  exit 1
fi

mkdir -p "$partial"
tar -xzf "$work/$tarball" -C "$partial"
# The release asset is newer than the copy in the tarball when a check result
# was attached after the build.
cp "$work/engine-$target.json" "$partial/engine.json"
mv "$partial" "$final"
echo "engine-install: installed $want in $final"

rescan="http://127.0.0.1:$port/api/engines/rescan"
if code=$(curl -sS -o /dev/null -w '%{http_code}' -m 10 -X POST "$rescan" 2>/dev/null); then
  if [ "$code" = "200" ] || [ "$code" = "204" ]; then
    echo "engine-install: the core on port $port rescanned the store"
  else
    echo "engine-install: the core on port $port answered HTTP $code to the rescan; restart it to list $want" >&2
  fi
else
  echo "engine-install: no core answers on port $port; the core lists $want at its next start"
fi
