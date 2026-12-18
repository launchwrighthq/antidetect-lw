; Macros that the installer and the launcher share (one-file-installer spec 2.8).

; Stop every process whose program file is under DIR: the launcher, the core, the engines
; and the window. PowerShell reads the folder from the environment, so no folder name is
; quoted into the command.
!macro StopBundle DIR
  System::Call 'kernel32::SetEnvironmentVariable(t "ANTIDETECT_STOP_PREFIX", t "${DIR}\")'
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:ANTIDETECT_STOP_PREFIX, 'OrdinalIgnoreCase') } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force }"`
  Pop $0
  ; Windows frees the program files a moment after the processes end.
  Sleep 2000
!macroend

; Wait up to SECONDS for a 200 answer of GET /api/health on PORT. $0 is 0 on an answer, and
; $1 is the answer. The NSISdl plugin of NSIS 3.09 does not connect to 127.0.0.1 on Windows 11,
; so PowerShell asks.
!macro WaitForHealth PORT SECONDS
  nsExec::ExecToStack `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "for ($$i = 0; $$i -lt ${SECONDS}; $$i++) { try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:${PORT}/api/health').Content; exit 0 } catch { Start-Sleep -Seconds 1 } }; exit 1"`
  Pop $0
  Pop $1
!macroend
