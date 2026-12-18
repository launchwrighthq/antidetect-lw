#!/usr/bin/env bash
# run-windows.sh <name> [chrome flags...]: serve a collector page on this machine, open it in
# headless Chrome on the Windows machine (ssh host WINDOWS_HOST) through an ssh reverse
# tunnel, save <out>/<name>.json, then stop
# that Chrome and remove its profile folder. TASK=1 starts Chrome through a one-shot schtasks /IT
# task in the logged-on session (real voices and speech), else from the ssh session (session 0).
# PAGE=voices serves voices.html instead of the hardware probe. OUT sets the result folder.
set -euo pipefail
here=$(dirname "$(readlink -f "$0")")
repo=$(cd "$here/../../../../.." && pwd)
name=$1; shift
host=${WINDOWS_HOST:?set WINDOWS_HOST to the ssh host of the Windows machine}
port=18765
task=${TASK:-0}
out=${OUT:-$here/results}
mkdir -p "$out"
if [ "${PAGE:-probe}" = voices ]; then
  python3 -I "$here/voices-server.py" $port --save-dir "$out" --once &
else
  options=$(mktemp)
  python3 -I -c 'import json, sys
from pathlib import Path
names = set()
for f in Path(sys.argv[1]).glob("*.json"):
    names.update(json.loads(f.read_text())["device"].get("fonts", []))
print(json.dumps({"fonts": sorted(names)}))' "$repo/packages/device-catalog/data/devices" > "$options"
  python3 -I "$repo/engine/build/hardware-probe/server.py" $port --options "$options" --save-dir "$out" --once &
fi
srv=$!
sleep 1
flags=""
for f in "$@"; do flags="$flags'$f',"; done
ps=$(cat <<PS
\$ErrorActionPreference = 'Stop'
\$ProgressPreference = 'SilentlyContinue'
\$dir = Join-Path \$env:LOCALAPPDATA 'Temp\hwprobe-ud'
if (Test-Path \$dir) { Remove-Item -Recurse -Force \$dir }
\$argv = @('--headless=new', "--user-data-dir=\$dir", '--no-first-run', '--no-default-browser-check', '--password-store=basic', $flags 'http://127.0.0.1:$port/?auto=1&name=$name')
\$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
if ('$task' -eq '1') {
  \$cmd = Join-Path \$env:LOCALAPPDATA 'Temp\hwprobe-run.cmd'
  \$line = '"' + \$chrome + '" ' + ((\$argv | ForEach-Object { '"' + \$_ + '"' }) -join ' ')
  Set-Content -Encoding ascii -Path \$cmd -Value ('@echo off', \$line)
  schtasks /Create /TN hwprobe-collect /TR ('"' + \$cmd + '"') /SC ONCE /ST 23:59 /IT /F | Out-Null
  schtasks /Run /TN hwprobe-collect | Out-Null
} else {
  Start-Process -FilePath \$chrome -ArgumentList \$argv | Out-Null
}
for (\$i = 0; \$i -lt 90; \$i++) {
  Start-Sleep -Seconds 2
  try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 'http://127.0.0.1:$port/options.json' | Out-Null } catch { break }
}
Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { \$_.CommandLine -match 'hwprobe-ud' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force }
Start-Sleep -Seconds 2
Remove-Item -Recurse -Force \$dir
if ('$task' -eq '1') { schtasks /Delete /TN hwprobe-collect /F | Out-Null; Remove-Item -Force \$cmd }
PS
)
enc=$(printf '%s' "$ps" | iconv -f UTF-8 -t UTF-16LE | base64 -w0)
ssh -o BatchMode=yes -o ExitOnForwardFailure=yes -R $port:127.0.0.1:$port "$host" \
  "powershell -NoProfile -NonInteractive -EncodedCommand $enc"
if kill -0 "$srv" 2>/dev/null; then
  kill "$srv"
  echo "run-windows: no result arrived from $host within 180 s" >&2
  exit 1
fi
ls -la "$out/$name.json"
