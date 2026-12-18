#!/bin/bash
# Remove an Antidetect LW bundle install from macOS. The data directory (profiles, cookies) stays.
set -euo pipefail
prefix=$(cd "$(dirname "$0")" && pwd)
conf="$prefix/install.conf"
label=$(sed -n 's/^label=//p' "$conf")
app=$(sed -n 's/^app=//p' "$conf")
[ -n "$label" ] || { echo "uninstall: $conf names no label" >&2; exit 1; }
case "$app" in
  */"Antidetect LW.app") ;;
  *) echo "uninstall: $conf names the app '$app', which is not an Antidetect LW.app" >&2; exit 1 ;;
esac
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$label.plist"
rm -rf "${app:?}" "${prefix:?}" "${prefix:?}.prev"
echo "Antidetect LW removed from $prefix"
