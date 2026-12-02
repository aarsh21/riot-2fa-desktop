Unicode true
!include MUI2.nsh
Name "Riot 2FA Offline"
OutFile "dist\Riot-2FA-Offline-${VERSION}-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Riot 2FA Offline"
RequestExecutionLevel user
SetCompressor lzma
!define MUI_FINISHPAGE_RUN "$INSTDIR\Riot 2FA Offline.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
Section
  SetOutPath "$INSTDIR"
  File /r "dist\app\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Riot 2FA Offline.lnk" "$INSTDIR\Riot 2FA Offline.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Riot2FAOffline" "DisplayName" "Riot 2FA Offline"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Riot2FAOffline" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Riot2FAOffline" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
  Delete "$SMPROGRAMS\Riot 2FA Offline.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Riot2FAOffline"
  Delete "$INSTDIR\Riot 2FA Offline.exe"
  Delete "$INSTDIR\gpuix.node"
  Delete "$INSTDIR\vcruntime140.dll"
  Delete "$INSTDIR\LICENSE.txt"
  RMDir /r "$INSTDIR\assets"
  RMDir /r "$INSTDIR\licenses"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
