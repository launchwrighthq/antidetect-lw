#!/usr/bin/env bash
# Remove an Antidetect LW bundle install. The data directory (profiles, cookies) stays.
set -euo pipefail
prefix=$(cd "$(dirname "$0")" && pwd)
# An argument names the unit. Else install.conf names it. An install from before
# install.conf removes the default unit only when that unit runs this prefix.
conf="$prefix/install.conf"
units="$HOME/.config/systemd/user"
if [ $# -gt 0 ]; then
  unit=$1
elif [ -f "$conf" ]; then
  unit=$(sed -n 's/^unit=//p' "$conf")
  [ -n "$unit" ] || { echo "uninstall: $conf names no unit" >&2; exit 1; }
else
  unit=antidetect-lw
  if ! grep -qxF "WorkingDirectory=$prefix/core" "$units/$unit.service" 2>/dev/null; then
    echo "uninstall: $prefix has no install.conf and $unit.service does not run it; run $prefix/uninstall.sh <unit>" >&2
    exit 1
  fi
fi
systemctl --user disable --now "$unit.service" >/dev/null 2>&1 || true
rm -f "$units/$unit.service" "$HOME/.local/share/applications/$unit.desktop"
systemctl --user daemon-reload
rm -rf "${prefix:?}" "${prefix:?}.prev"
echo "Antidetect LW removed from $prefix"
