#!/bin/sh
# Antidetect LW installer for macOS arm64. Run:
#   sh <this file> [--prefix DIR] [--port N] [--data-dir DIR] [--label NAME] [--app-dir DIR]
# It unpacks the app into the prefix (default ~/.local/opt/antidetect-lw-bundle), keeps the
# previous install as <prefix>.prev, and starts the launchd user agent. No root is needed.
set -eu
prefix="$HOME/.local/opt/antidetect-lw-bundle"
label=com.launchwright.antidetect.core
left=$#
while [ "$left" -gt 0 ]; do
  [ "$left" -ge 2 ] || { echo "install: $1 needs a value" >&2; exit 1; }
  case "$1" in
    --prefix) prefix=$2 ;;
    --label) label=$2; set -- "$@" "$1" "$2" ;;
    --port|--data-dir|--app-dir) set -- "$@" "$1" "$2" ;;
    *) echo "install: unknown argument $1" >&2; exit 1 ;;
  esac
  shift 2
  left=$((left - 2))
done
[ "$(uname -s)-$(uname -m)" = Darwin-arm64 ] || { echo "install: this build is for macOS on Apple silicon (arm64)" >&2; exit 1; }
for tool in tar gzip curl launchctl plutil codesign; do
  command -v "$tool" >/dev/null || { echo "install: $tool is missing" >&2; exit 1; }
done
line=$(awk '/^__ANTIDETECT_PAYLOAD__$/ { print NR + 1; exit }' "$0")
echo "Unpacking into $prefix.new"
rm -rf "$prefix.new"
mkdir -p "$prefix.new"
tail -n +"$line" "$0" | tar -xz -C "$prefix.new" --strip-components=1
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
rm -rf "$prefix.prev"
[ -d "$prefix" ] && mv "$prefix" "$prefix.prev"
mv "$prefix.new" "$prefix"
exec "$prefix/install.sh" "$@"
__ANTIDETECT_PAYLOAD__
