#!/usr/bin/env bash
# Set up an unpacked Antidetect LW bundle: the user service, the app window and its launcher.
# The .run header runs it after it unpacks the payload (one-file-installer spec 2.2).
set -euo pipefail
prefix=$(cd "$(dirname "$0")" && pwd)
port=4765
data_dir="$HOME/.antidetect-lw"
unit=antidetect-lw
while [ $# -gt 0 ]; do
  case "$1" in
    --port) port=$2; shift 2 ;;
    --data-dir) data_dir=$2; shift 2 ;;
    --unit) unit=$2; shift 2 ;;
    *) echo "install: unknown argument $1" >&2; exit 1 ;;
  esac
done
mcp_port=$((port + 1))
units="$HOME/.config/systemd/user"
mkdir -p "$units" "$HOME/.local/share/applications"

# An install under the old name holds the same port (public open-source spec 3.1).
# Its unit and menu entry go. Its bundle folder stays for its own uninstall.sh.
# An old unit is one that a bundle made (install.conf and uninstall.sh beside its core), with a
# product name other than Antidetect LW. A unit of a dev checkout has no bundle and stays.
for old_service in "$units"/antidetect-*.service; do
  [ -f "$old_service" ] || continue
  old_unit=$(basename "$old_service" .service)
  [ "$old_unit" != "$unit" ] || continue
  grep -q '^Description=Antidetect [A-Z]* core ' "$old_service" || continue
  ! grep -q '^Description=Antidetect LW ' "$old_service" || continue
  old_core=$(sed -n 's/^WorkingDirectory=//p' "$old_service")
  [ -f "${old_core%/core}/install.conf" ] && [ -f "${old_core%/core}/uninstall.sh" ] || continue
  systemctl --user disable --now "$old_unit.service" >/dev/null 2>&1 || true
  rm -f "$old_service" "$HOME/.local/share/applications/$old_unit.desktop"
  echo "Stopped and removed the old unit $old_unit.service."
  echo "The old bundle stays in ${old_core%/core}. Remove it with ${old_core%/core}/uninstall.sh"
done
# The same move as the core makes at its first start (spec 2.3). The core refuses to move when
# both folders exist, so the folder of the old name moves before mkdir makes the new one.
old_data="$HOME/.antidetect-vp"
if [ "$data_dir" = "$HOME/.antidetect-lw" ] && [ ! -e "$data_dir" ] && [ -d "$old_data" ]; then
  mv "$old_data" "$data_dir"
  echo "Moved the profiles from $old_data to $data_dir."
fi
mkdir -p "$data_dir"
# uninstall.sh reads the unit from here, so it removes this install and no other.
printf 'unit=%s\nport=%s\ndata_dir=%s\n' "$unit" "$port" "$data_dir" > "$prefix/install.conf"

# WSL never starts graphical-session.target, so the unit hangs off default.target there, and
# the user manager gets the WSLg display at every start.
wanted_by=graphical-session.target
if grep -qi microsoft /proc/version 2>/dev/null; then
  wanted_by=default.target
  mkdir -p "$HOME/.config/environment.d"
  printf 'DISPLAY=:0\nWAYLAND_DISPLAY=wayland-0\n' > "$HOME/.config/environment.d/wslg.conf"
  systemctl --user set-environment DISPLAY=:0 WAYLAND_DISPLAY=wayland-0
fi

# The app window: the AppImage unpacked, so it needs no libfuse2.
rm -rf "$prefix/shell/squashfs-root"
appimage=$(find "$prefix/shell" -maxdepth 1 -name '*.AppImage' | head -n 1)
[ -n "$appimage" ] || { echo "install: no AppImage in $prefix/shell" >&2; exit 1; }
chmod +x "$appimage"
(cd "$prefix/shell" && "$appimage" --appimage-extract >/dev/null)
icon=$(find "$prefix/shell/squashfs-root/usr/share/icons" -path '*128x128*' -name '*.png' | head -n 1)

cat >"$prefix/bin/antidetect-lw" <<EOF
#!/bin/sh
ANTIDETECT_CORE_URL=http://127.0.0.1:$port exec "$prefix/shell/squashfs-root/AppRun" "\$@"
EOF
chmod +x "$prefix/bin/antidetect-lw"

cat >"$units/$unit.service" <<EOF
[Unit]
Description=Antidetect LW core (API $port, agent control $mcp_port)
After=graphical-session.target

[Service]
WorkingDirectory=$prefix/core
Environment=ANTIDETECT_PORT=$port
Environment=ANTIDETECT_DATA_DIR=$data_dir
Environment=ANTIDETECT_ENGINE_DIR=$prefix/engines
Environment=ANTIDETECT_FONT_STORE=$prefix/fonts
Environment=ANTIDETECT_UI_DIR=$prefix/ui
Environment=ANTIDETECT_MCP_PORT=$mcp_port
Environment="ANTIDETECT_ENGINE_ARGS=--no-sandbox --password-store=basic --ozone-platform-hint=auto"
ExecStart=$prefix/node/bin/node $prefix/core/node_modules/tsx/dist/cli.mjs src/main.ts
Restart=on-failure

[Install]
WantedBy=$wanted_by
EOF

cat >"$HOME/.local/share/applications/$unit.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Antidetect LW
Comment=Antidetect browser profiles
Exec=$prefix/bin/antidetect-lw
Icon=$icon
Terminal=false
Categories=Network;WebBrowser;
StartupWMClass=antidetect-lw-shell
EOF

systemctl --user import-environment DISPLAY WAYLAND_DISPLAY XAUTHORITY XDG_RUNTIME_DIR 2>/dev/null || true
systemctl --user daemon-reload
systemctl --user enable "$unit.service" >/dev/null
systemctl --user restart "$unit.service"
for _ in $(seq 1 90); do
  curl -sf "http://127.0.0.1:$port/api/health" >/dev/null && break
  sleep 1
done
health=$(curl -s "http://127.0.0.1:$port/api/health" || true)
echo "Antidetect LW $(cat "$prefix/VERSION") is installed in $prefix"
echo "Service $unit.service on http://127.0.0.1:$port: ${health:-no answer, see journalctl --user -u $unit}"
echo "Open it from the app menu (Antidetect LW), or run $prefix/bin/antidetect-lw"
echo "Remove it with $prefix/uninstall.sh (the profiles in $data_dir stay)"
