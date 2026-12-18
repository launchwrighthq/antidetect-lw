#!/bin/sh
# Antidetect LW installer for Linux x64. Run: sh <this file> [--prefix DIR] [--port N] [--data-dir DIR] [--unit NAME]
# It unpacks the app into the prefix (default ~/.local/opt/antidetect-lw-bundle), keeps the
# previous install as <prefix>.prev, and starts the user service. No root is needed.
set -eu
prefix="$HOME/.local/opt/antidetect-lw-bundle"
unit=antidetect-lw
pass=""
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) prefix=$2; shift 2 ;;
    --unit) unit=$2; pass="$pass --unit $2"; shift 2 ;;
    --port|--data-dir) pass="$pass $1 $2"; shift 2 ;;
    *) echo "install: unknown argument $1" >&2; exit 1 ;;
  esac
done
[ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] || { echo "install: this build is for Linux x86_64" >&2; exit 1; }
for tool in tar gzip curl systemctl; do
  command -v "$tool" >/dev/null || { echo "install: $tool is missing" >&2; exit 1; }
done
line=$(awk '/^__ANTIDETECT_PAYLOAD__$/ { print NR + 1; exit }' "$0")
echo "Unpacking into $prefix.new"
rm -rf "$prefix.new"
mkdir -p "$prefix.new"
tail -n +"$line" "$0" | tar -xz -C "$prefix.new" --strip-components=1
systemctl --user stop "$unit.service" 2>/dev/null || true
rm -rf "$prefix.prev"
[ -d "$prefix" ] && mv "$prefix" "$prefix.prev"
mv "$prefix.new" "$prefix"
# shellcheck disable=SC2086
exec "$prefix/install.sh" $pass
__ANTIDETECT_PAYLOAD__
