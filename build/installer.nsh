!macro customCheckAppRunning
  InitPluginsDir
  File /oname=$PLUGINSDIR\quit-voz.ps1 "${BUILD_RESOURCES_DIR}\quit-voz.ps1"
  nsExec::ExecToStack /TIMEOUT=20000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\quit-voz.ps1" -AppPath "$INSTDIR\${APP_EXECUTABLE_FILENAME}" -CheckOnly`
  Pop $R0
  Pop $R1
  ${If} $R0 == 42
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "Voz must close before continuing. Finish any dictation, then click OK. Your settings will be retained." /SD IDOK IDOK +2
    Quit
    nsExec::ExecToStack /TIMEOUT=20000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\quit-voz.ps1" -AppPath "$INSTDIR\${APP_EXECUTABLE_FILENAME}"`
    Pop $R0
    Pop $R1
  ${EndIf}
  ${If} $R0 != 0
    DetailPrint "Voz shutdown failed: $R1"
    MessageBox MB_OK|MB_ICONSTOP "Voz could not be shut down safely. The operation has stopped. $R1" /SD IDOK
    Quit
  ${EndIf}
!macroend
