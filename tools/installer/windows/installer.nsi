; The one-file Windows installer (one-file-installer spec 2.8).
;   setup.exe [/S] [/PORT=N] [/DATA=DIR] [/NAME=NAME] [/D=PREFIX]
; makensis needs -DPAYLOAD=<folder>, -DOUT=<file>, -DICON=<file> and -DVERSION=<text>.
Unicode true
; Not solid: a solid installer first unpacks its whole 2 GB block to the temp folder.
SetCompressor lzma
RequestExecutionLevel user
Name "Antidetect LW"
OutFile "${OUT}"
Icon "${ICON}"
UninstallIcon "${ICON}"
InstallDir "$LOCALAPPDATA\Programs\antidetect-lw-bundle"
ShowInstDetails show

!include FileFunc.nsh
!include TextFunc.nsh
!include LogicLib.nsh
!include x64.nsh
!include "bundle.nsh"

!define RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall"

Page directory
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Var BundleName
Var Port
Var McpPort
Var DataDir
Var Shortcut
Var EngineArgs

!macro Refuse TEXT
  MessageBox MB_ICONSTOP "${TEXT}" /SD IDOK
  SetErrorLevel 1
  Quit
!macroend

!macro Option SWITCH VAR
  ClearErrors
  ${GetOptions} $R0 "${SWITCH}" $R1
  ${IfNot} ${Errors}
    StrCpy ${VAR} $R1
  ${EndIf}
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    !insertmacro Refuse "Antidetect LW needs Windows on x64."
  ${EndIf}
  StrCpy $BundleName "antidetect-lw"
  StrCpy $Port 4765
  StrCpy $DataDir "$PROFILE\.antidetect-lw"
  ${GetParameters} $R0
  !insertmacro Option "/NAME=" $BundleName
  !insertmacro Option "/PORT=" $Port
  !insertmacro Option "/DATA=" $DataDir
  ${If} $Port < 1024
  ${OrIf} $Port > 65534
    !insertmacro Refuse "Antidetect LW: /PORT=$Port is not a port from 1024 to 65534."
  ${EndIf}
  IntOp $McpPort $Port + 1
  StrCpy $Shortcut "$SMPROGRAMS\Antidetect LW.lnk"
  ${If} $BundleName != "antidetect-lw"
    StrCpy $Shortcut "$SMPROGRAMS\Antidetect LW ($BundleName).lnk"
  ${EndIf}
FunctionEnd

; fonts.links holds two lines for each file that the font store shares between OS folders:
; the path of the link, then the path of the file that the payload holds.
Function LinkFonts
  FileOpen $R2 "$INSTDIR.new\fonts.links" r
  ${Do}
    ClearErrors
    FileReadUTF16LE $R2 $R3
    FileReadUTF16LE $R2 $R4
    ${If} ${Errors}
      ${Break}
    ${EndIf}
    ${TrimNewLines} $R3 $R3
    ${TrimNewLines} $R4 $R4
    System::Call 'kernel32::CreateHardLink(t "$INSTDIR.new\fonts\$R3", t "$INSTDIR.new\fonts\$R4", p 0) i .r0'
    ${If} $0 = 0
      CopyFiles /SILENT "$INSTDIR.new\fonts\$R4" "$INSTDIR.new\fonts\$R3"
    ${EndIf}
  ${Loop}
  FileClose $R2
FunctionEnd

; An install under the old name holds the same port (public open-source spec 3.1).
; Its core stops, and its login start, uninstall entry and Start menu entry go. Its folder
; stays for its own uninstall.exe. An old install is an uninstall entry "antidetect-*" whose
; DisplayName names an Antidetect product other than Antidetect LW.
Function RemoveOldInstall
  StrCpy $R5 0
  ${Do}
    EnumRegKey $R6 HKCU "${UNINSTALL_KEY}" $R5
    ${If} $R6 == ""
      ${Break}
    ${EndIf}
    IntOp $R5 $R5 + 1
    StrCpy $R8 $R6 11
    ReadRegStr $R9 HKCU "${UNINSTALL_KEY}\$R6" DisplayName
    StrCpy $R4 $R9 11
    ReadRegStr $R7 HKCU "${UNINSTALL_KEY}\$R6" InstallLocation
    ${If} $R8 != "antidetect-"
    ${OrIf} $R6 == $BundleName
    ${OrIf} $R4 != "Antidetect "
    ${OrIf} $R9 == "Antidetect LW"
    ${OrIf} $R7 == ""
      ${Continue}
    ${EndIf}
    !insertmacro StopBundle "$R7"
    ReadINIStr $R4 "$R7\install.ini" core shortcut
    ${If} $R4 != ""
      Delete "$R4"
    ${EndIf}
    DeleteRegValue HKCU "${RUN_KEY}" "$R6"
    DeleteRegKey HKCU "${UNINSTALL_KEY}\$R6"
    ; The next key moved into the index of the deleted one.
    IntOp $R5 $R5 - 1
    DetailPrint "Stopped the old install in $R7. Remove it with $R7\uninstall.exe"
  ${Loop}
FunctionEnd

; The same move as the core makes at its first start (spec 2.3). The core refuses to move when
; both folders exist, so the folder of the old name moves before the new one is made.
!define OLD_DATA_DIR "$PROFILE\.antidetect-vp"
Function MoveOldData
  ${If} $DataDir == "$PROFILE\.antidetect-lw"
  ${AndIfNot} ${FileExists} "$DataDir"
  ${AndIf} ${FileExists} "${OLD_DATA_DIR}\*"
    ClearErrors
    Rename "${OLD_DATA_DIR}" "$DataDir"
    ${If} ${Errors}
      !insertmacro Refuse "Antidetect LW: cannot move ${OLD_DATA_DIR} to $DataDir. A program still holds a file there."
    ${EndIf}
    DetailPrint "Moved the profiles from ${OLD_DATA_DIR} to $DataDir."
  ${EndIf}
FunctionEnd

Section
  ${DirState} "$INSTDIR" $0
  ${If} $0 = 1
  ${AndIfNot} ${FileExists} "$INSTDIR\install.ini"
    !insertmacro Refuse "Antidetect LW: $INSTDIR holds other files. Choose an empty folder."
  ${EndIf}

  RMDir /r "$INSTDIR.new"
  SetOutPath "$INSTDIR.new"
  File /r "${PAYLOAD}\*"
  Call LinkFonts
  ; A folder that is the working directory of this process cannot move.
  SetOutPath "$TEMP"

  ; A second install keeps the engine arguments that the user set in install.ini.
  ReadINIStr $EngineArgs "$INSTDIR\install.ini" core engineArgs
  !insertmacro StopBundle "$INSTDIR"
  Call RemoveOldInstall
  Call MoveOldData
  RMDir /r "$INSTDIR.prev"
  ; Windows holds the folder of an ended process for a few seconds.
  ${For} $R6 1 30
    ClearErrors
    ${If} ${FileExists} "$INSTDIR\*"
      Rename "$INSTDIR" "$INSTDIR.prev"
    ${EndIf}
    ${IfNot} ${Errors}
      ${Break}
    ${EndIf}
    Sleep 1000
  ${Next}
  ${IfNot} ${Errors}
    Rename "$INSTDIR.new" "$INSTDIR"
  ${EndIf}
  ${If} ${Errors}
    ; The old install stays, so its core starts again.
    Exec '"$INSTDIR\antidetect-lw.exe" /core'
    !insertmacro Refuse "Antidetect LW: cannot move the new files to $INSTDIR. A program still holds a file there. The new files are in $INSTDIR.new."
  ${EndIf}

  WriteUninstaller "$INSTDIR\uninstall.exe"
  WriteINIStr "$INSTDIR\install.ini" core name "$BundleName"
  WriteINIStr "$INSTDIR\install.ini" core port "$Port"
  WriteINIStr "$INSTDIR\install.ini" core mcpPort "$McpPort"
  WriteINIStr "$INSTDIR\install.ini" core dataDir "$DataDir"
  WriteINIStr "$INSTDIR\install.ini" core engineArgs "$EngineArgs"
  WriteINIStr "$INSTDIR\install.ini" core shortcut "$Shortcut"
  CreateDirectory "$DataDir"

  WriteRegStr HKCU "${RUN_KEY}" "$BundleName" '"$INSTDIR\antidetect-lw.exe" /core'
  CreateShortcut "$Shortcut" "$INSTDIR\antidetect-lw.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}\$BundleName" DisplayName "Antidetect LW"
  WriteRegStr HKCU "${UNINSTALL_KEY}\$BundleName" DisplayVersion "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}\$BundleName" Publisher "Launchwright"
  WriteRegStr HKCU "${UNINSTALL_KEY}\$BundleName" DisplayIcon "$INSTDIR\antidetect-lw.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}\$BundleName" InstallLocation "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}\$BundleName" UninstallString '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}\$BundleName" QuietUninstallString '"$INSTDIR\uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}\$BundleName" NoModify 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}\$BundleName" NoRepair 1

  Exec '"$INSTDIR\antidetect-lw.exe" /core'
  ; The first start reads the engine through the virus scanner, so the wait allows 240 s.
  !insertmacro WaitForHealth $Port 240
  ${TrimNewLines} $1 $R5
  FileOpen $R2 "$INSTDIR\install-report.txt" w
  FileWrite $R2 "Antidetect LW ${VERSION} is installed in $INSTDIR$\r$\n"
  ${If} $0 != 0
    FileWrite $R2 "The core on http://127.0.0.1:$Port gave no healthy answer in 240 s. Read $DataDir\logs\core.log$\r$\n"
    SetErrorLevel 2
  ${Else}
    FileWrite $R2 "The core on http://127.0.0.1:$Port answers: $R5$\r$\n"
  ${EndIf}
  FileWrite $R2 "Remove it with $INSTDIR\uninstall.exe (the profiles in $DataDir stay)$\r$\n"
  FileClose $R2
  DetailPrint "Core on http://127.0.0.1:$Port: $R5"
SectionEnd

Section Uninstall
  ReadINIStr $BundleName "$INSTDIR\install.ini" core name
  ReadINIStr $Shortcut "$INSTDIR\install.ini" core shortcut
  ${If} $BundleName == ""
    !insertmacro Refuse "Antidetect LW: $INSTDIR\install.ini is missing, so this folder is not an install."
  ${EndIf}
  !insertmacro StopBundle "$INSTDIR"
  DeleteRegValue HKCU "${RUN_KEY}" "$BundleName"
  DeleteRegKey HKCU "${UNINSTALL_KEY}\$BundleName"
  Delete "$Shortcut"
  SetOutPath "$TEMP"
  RMDir /r "$INSTDIR.prev"
  RMDir /r "$INSTDIR"
SectionEnd
