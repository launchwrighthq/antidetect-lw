# The launch script of run_windows.py, filled in there. It starts Chrome with a
# temp profile, waits until the page server of run_windows.py stops answering,
# then stops that Chrome and removes the profile, the font set and itself.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$temp = Join-Path $env:LOCALAPPDATA 'Temp'
$dir = Join-Path $temp 'hwprobe-ud'
$fontSet = Join-Path $temp '@FONT_SET_NAME@'
if (Test-Path $dir) { Remove-Item -Recurse -Force $dir }
$line = @'
@LINE@
'@
$line = $line.Trim().Replace('@UD_TOKEN@', $dir).Replace('@FONT_SET_TOKEN@', $fontSet)
Start-Process -FilePath '@CHROME@' -ArgumentList $line | Out-Null
for ($i = 0; $i -lt 150; $i++) {
  Start-Sleep -Seconds 2
  try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 'http://127.0.0.1:@PAGE_PORT@/options.json' | Out-Null } catch { break }
}
Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -match 'hwprobe-ud' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
Remove-Item -Recurse -Force $dir
if (Test-Path $fontSet) { Remove-Item -Force $fontSet }
Remove-Item -Force (Join-Path $temp '@PS1_NAME@')
