#!/bin/bash
# Set up an unpacked Antidetect LW bundle on macOS: the launchd user agent and the window app.
# The .run header runs it after it unpacks the payload (one-file-installer spec 2.7).
set -euo pipefail
prefix=$(cd "$(dirname "$0")" && pwd)
port=4765
data_dir="$HOME/.antidetect-lw"
label=com.launchwright.antidetect.core
app_dir="$HOME/Applications"
while [ $# -gt 0 ]; do
  [ $# -ge 2 ] || { echo "install: $1 needs a value" >&2; exit 1; }
  case "$1" in
    --port) port=$2 ;;
    --data-dir) data_dir=$2 ;;
    --label) label=$2 ;;
    --app-dir) app_dir=$2 ;;
    *) echo "install: unknown argument $1" >&2; exit 1 ;;
  esac
  shift 2
done
mcp_port=$((port + 1))
domain="gui/$(id -u)"
agent="$HOME/Library/LaunchAgents/$label.plist"
app="$app_dir/Antidetect LW.app"
log="$data_dir/logs/core.log"

# An install under the old name holds the same port (public open-source spec 3.1).
# Its agent goes. Its bundle folder and app stay for its own uninstall.sh.
# An old agent is one that a bundle made (its install.conf names the agent label) for an app
# other than Antidetect LW.
for old_agent in "$HOME"/Library/LaunchAgents/*.antidetect.core.plist; do
  [ -f "$old_agent" ] || continue
  old_label=$(basename "$old_agent" .plist)
  [ "$old_label" != "$label" ] || continue
  old_core=$(plutil -extract WorkingDirectory raw -o - "$old_agent" 2>/dev/null || true)
  old_conf="${old_core%/core}/install.conf"
  [ -n "$old_core" ] && [ -f "$old_conf" ] || continue
  grep -qxF "label=$old_label" "$old_conf" || continue
  ! grep -q '/Antidetect LW\.app$' "$old_conf" || continue
  launchctl bootout "$domain/$old_label" 2>/dev/null || true
  for _ in $(seq 1 30); do
    launchctl print "$domain/$old_label" >/dev/null 2>&1 || break
    sleep 1
  done
  rm -f "$old_agent"
  echo "Stopped and removed the old agent $old_label."
  echo "The old bundle stays in ${old_core%/core}. Remove it with ${old_core%/core}/uninstall.sh"
done
# The same move as the core makes at its first start (spec 2.3). The core refuses to move when
# both folders exist, so the folder of the old name moves before mkdir makes the new one.
old_data="$HOME/.antidetect-vp"
if [ "$data_dir" = "$HOME/.antidetect-lw" ] && [ ! -e "$data_dir" ] && [ -d "$old_data" ]; then
  mv "$old_data" "$data_dir"
  echo "Moved the profiles from $old_data to $data_dir."
fi
mkdir -p "$data_dir/logs" "$app_dir" "$HOME/Library/LaunchAgents" "$prefix/bin"
printf 'label=%s\napp=%s\n' "$label" "$app" > "$prefix/install.conf"

# The window app. Launch Services gives it the core URL from LSEnvironment. The edit of
# Info.plist breaks the signature of the bundle, so the copy gets a new ad-hoc signature.
rm -rf "$app"
cp -R "$prefix/shell/Antidetect LW.app" "$app"
plutil -replace LSEnvironment -json "{\"ANTIDETECT_CORE_URL\":\"http://127.0.0.1:$port\"}" "$app/Contents/Info.plist"
codesign --force --deep --sign - "$app"

cat >"$prefix/bin/antidetect-lw" <<EOF
#!/bin/sh
exec open "$app"
EOF
chmod +x "$prefix/bin/antidetect-lw"

# --use-mock-keychain: the engine never opens a Keychain dialog for the cookie key.
cat >"$agent" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>$prefix/node/bin/node</string>
    <string>$prefix/core/node_modules/tsx/dist/cli.mjs</string>
    <string>src/main.ts</string>
  </array>
  <key>WorkingDirectory</key><string>$prefix/core</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>ANTIDETECT_PORT</key><string>$port</string>
    <key>ANTIDETECT_DATA_DIR</key><string>$data_dir</string>
    <key>ANTIDETECT_ENGINE_DIR</key><string>$prefix/engines</string>
    <key>ANTIDETECT_FONT_STORE</key><string>$prefix/fonts</string>
    <key>ANTIDETECT_UI_DIR</key><string>$prefix/ui</string>
    <key>ANTIDETECT_MCP_PORT</key><string>$mcp_port</string>
    <key>ANTIDETECT_ENGINE_ARGS</key><string>--use-mock-keychain</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key><false/>
  </dict>
  <key>StandardOutPath</key><string>$log</string>
  <key>StandardErrorPath</key><string>$log</string>
</dict>
</plist>
EOF
plutil -lint "$agent" >/dev/null

# launchd removes a booted-out agent only after its process exits.
launchctl bootout "$domain/$label" 2>/dev/null || true
for _ in $(seq 1 30); do
  launchctl print "$domain/$label" >/dev/null 2>&1 || break
  sleep 1
done
launchctl bootstrap "$domain" "$agent" || {
  echo "install: launchd refused $agent in $domain. A desktop session of $(id -un) must be logged in." >&2
  exit 1
}
for _ in $(seq 1 90); do
  curl -sf "http://127.0.0.1:$port/api/health" >/dev/null && break
  sleep 1
done
health=$(curl -s "http://127.0.0.1:$port/api/health" || true)
echo "Antidetect LW $(cat "$prefix/VERSION") is installed in $prefix"
echo "Agent $label on http://127.0.0.1:$port: ${health:-no answer, see $log and launchctl print $domain/$label}"
echo "Open Antidetect LW from Launchpad or Spotlight, or run $prefix/bin/antidetect-lw"
echo "Remove it with $prefix/uninstall.sh (the profiles in $data_dir stay)"
