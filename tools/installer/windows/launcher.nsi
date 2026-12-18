; antidetect-lw.exe, the launcher of a Windows bundle (one-file-installer spec 2.8).
;   antidetect-lw.exe /core   runs the core with no console window and restarts it after a failure
;   antidetect-lw.exe         starts the core when it does not run, then opens the window
; It reads install.ini beside itself. makensis needs -DOUT=<file> and -DICON=<file>.
Unicode true
SilentInstall silent
RequestExecutionLevel user
Name "Antidetect LW"
OutFile "${OUT}"
Icon "${ICON}"

!include FileFunc.nsh
!include LogicLib.nsh
!include "bundle.nsh"

Var BundleName
Var Port
Var McpPort
Var DataDir
Var EngineArgs

!macro SetEnv NAME VALUE
  System::Call 'kernel32::SetEnvironmentVariable(t "${NAME}", t "${VALUE}")'
!macroend

Function RunCore
  ; The mutex lives as long as this process, so a second /core for the same name exits here.
  System::Call 'kernel32::CreateMutex(p 0, i 0, t "Local\antidetect-lw-core-$BundleName") p .r0 ?e'
  Pop $1
  ${If} $1 = 183
    Return
  ${EndIf}
  CreateDirectory "$DataDir\logs"
  Delete "$DataDir\logs\core.log.1"
  Rename "$DataDir\logs\core.log" "$DataDir\logs\core.log.1"
  !insertmacro SetEnv ANTIDETECT_PORT "$Port"
  !insertmacro SetEnv ANTIDETECT_DATA_DIR "$DataDir"
  !insertmacro SetEnv ANTIDETECT_ENGINE_DIR "$EXEDIR\engines"
  !insertmacro SetEnv ANTIDETECT_FONT_STORE "$EXEDIR\fonts"
  !insertmacro SetEnv ANTIDETECT_UI_DIR "$EXEDIR\ui"
  !insertmacro SetEnv ANTIDETECT_MCP_PORT "$McpPort"
  !insertmacro SetEnv ANTIDETECT_ENGINE_ARGS "$EngineArgs"
  SetOutPath "$EXEDIR\core"
  ${Do}
    nsExec::Exec '"$SYSDIR\cmd.exe" /d /s /c ""$EXEDIR\node\node.exe" node_modules\tsx\dist\cli.mjs src/main.ts >> "$DataDir\logs\core.log" 2>&1"'
    Pop $0
    ${If} $0 == 0
      ${Break}
    ${EndIf}
    Sleep 5000
  ${Loop}
FunctionEnd

Function OpenWindow
  Exec '"$EXEPATH" /core'
  !insertmacro WaitForHealth $Port 30
  !insertmacro SetEnv ANTIDETECT_CORE_URL "http://127.0.0.1:$Port"
  Exec '"$EXEDIR\shell\antidetect-lw-shell.exe"'
FunctionEnd

Section
  ReadINIStr $BundleName "$EXEDIR\install.ini" core name
  ReadINIStr $Port "$EXEDIR\install.ini" core port
  ReadINIStr $McpPort "$EXEDIR\install.ini" core mcpPort
  ReadINIStr $DataDir "$EXEDIR\install.ini" core dataDir
  ReadINIStr $EngineArgs "$EXEDIR\install.ini" core engineArgs
  ${If} $Port == ""
    MessageBox MB_ICONSTOP "Antidetect LW: $EXEDIR\install.ini is missing or has no port. Run the installer again." /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/core" $R1
  ${If} ${Errors}
    Call OpenWindow
  ${Else}
    Call RunCore
  ${EndIf}
SectionEnd
