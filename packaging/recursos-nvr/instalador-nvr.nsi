; Instalador de OmniGuard NVR (nodo de grabacion). Lo compila packaging\build-nvr.ps1 con:
;   makensis /DVERSION=1.21.0 /DSTAGE=<carpeta staging> /DOUTFILE=<exe de salida> /DICONO=<ico> instalador-nvr.nsi
; Instalacion silenciada: OmniGuard-NVR-Setup.exe /S [/GRABACIONES=D:\grabaciones] [/D=C:\Program Files\OmniGuard NVR]
Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

!ifndef VERSION
  !define VERSION "0.0.0"
!endif

Name "OmniGuard NVR ${VERSION}"
OutFile "${OUTFILE}"
InstallDir "$PROGRAMFILES64\OmniGuard NVR"
InstallDirRegKey HKLM "Software\OmniGuardNVR" "InstallDir"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
BrandingText "OmniGuard NVR ${VERSION}"
ShowInstDetails show

!ifdef ICONO
  !define MUI_ICON "${ICONO}"
  !define MUI_UNICON "${ICONO}"
!endif

Var GrabDir
Var Clave

; --- Paginas ---
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_HEADER_TEXT "Carpeta de instalacion"
!define MUI_PAGE_HEADER_SUBTEXT "Programa del NVR (no las grabaciones)."
!insertmacro MUI_PAGE_DIRECTORY
; Segunda pagina de carpeta: donde se guardan las grabaciones (usar un disco grande)
!define MUI_PAGE_HEADER_TEXT "Carpeta de grabaciones"
!define MUI_PAGE_HEADER_SUBTEXT "Elija el disco donde este NVR guardara los videos. Debe tener mucho espacio libre."
!define MUI_DIRECTORYPAGE_TEXT_TOP "Las grabaciones de las camaras se guardan en esta carpeta. Se recomienda un disco dedicado."
!define MUI_DIRECTORYPAGE_VARIABLE $GrabDir
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "OmniGuard NVR instalado"
!define MUI_FINISHPAGE_TEXT "El NVR quedo funcionando como servicio. Para agregarlo en OmniGuard (Dispositivos > Agregar NVR) necesita su clave de emparejamiento: se mostro al terminar y puede verla cuando quiera en el menu Inicio > OmniGuard NVR > Ver clave del NVR."
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Spanish"

Function .onInit
  SetRegView 64
  StrCpy $GrabDir "C:\ProgramData\OmniGuardNVR\recordings"
  ReadEnvStr $0 "ProgramData"
  ${If} $0 != ""
    StrCpy $GrabDir "$0\OmniGuardNVR\recordings"
  ${EndIf}
  ReadRegStr $1 HKLM "Software\OmniGuardNVR" "RecordingsDir"
  ${If} $1 != ""
    StrCpy $GrabDir $1
  ${EndIf}
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/GRABACIONES=" $1
  ${IfNot} ${Errors}
    StrCpy $GrabDir $1
  ${EndIf}
FunctionEnd

Section "OmniGuard NVR" SecMain
  SetRegView 64
  SetOutPath "$INSTDIR"
  ; Reinstalacion/actualizacion: detener lo que este corriendo antes de reemplazar archivos
  IfFileExists "$INSTDIR\omniguard-nvr.ps1" 0 +2
    nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\omniguard-nvr.ps1" -Accion Detener'

  File /r "${STAGE}\*.*"

  WriteRegStr HKLM "Software\OmniGuardNVR" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "Software\OmniGuardNVR" "RecordingsDir" "$GrabDir"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\OmniGuardNVR" "DisplayName" "OmniGuard NVR"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\OmniGuardNVR" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\OmniGuardNVR" "Publisher" "OmniGuard"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\OmniGuardNVR" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\OmniGuardNVR" "NoModify" 1
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\OmniGuardNVR" "NoRepair" 1
  WriteUninstaller "$INSTDIR\Desinstalar.exe"

  ; Servicios, permisos, firewall y arranque
  DetailPrint "Configurando servicios del NVR..."
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\omniguard-nvr.ps1" -Accion Instalar -Grabaciones "$GrabDir"'
  Pop $0
  ${If} $0 != 0
    DetailPrint "La configuracion del NVR devolvio el codigo $0 (revise C:\ProgramData\OmniGuardNVR\logs)."
    ${IfNot} ${Silent}
      MessageBox MB_ICONEXCLAMATION|MB_OK "El NVR se instalo pero la configuracion de servicios devolvio el codigo $0. Revise C:\ProgramData\OmniGuardNVR\logs."
    ${EndIf}
  ${EndIf}

  ; Atajos
  SetShellVarContext all
  CreateDirectory "$SMPROGRAMS\OmniGuard NVR"
  CreateShortcut "$SMPROGRAMS\OmniGuard NVR\Ver clave del NVR.lnk" "powershell.exe" '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\ver-clave.ps1"' "$INSTDIR\icono.ico"
  CreateShortcut "$SMPROGRAMS\OmniGuard NVR\Desinstalar OmniGuard NVR.lnk" "$INSTDIR\Desinstalar.exe"

  ; Clave de emparejamiento: se muestra una vez al terminar (instalacion con interfaz)
  nsExec::ExecToStack 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\omniguard-nvr.ps1" -Accion VerClave'
  Pop $0
  Pop $Clave
  ${If} $0 == 0
    ${IfNot} ${Silent}
      MessageBox MB_ICONINFORMATION|MB_OK "Clave de emparejamiento de este NVR:$\r$\n$\r$\n$Clave$\r$\n$\r$\nEscribala en OmniGuard > Dispositivos > Agregar NVR. Es secreta. Podra verla de nuevo en el menu Inicio > OmniGuard NVR > Ver clave del NVR."
    ${EndIf}
  ${EndIf}
SectionEnd

Section "Uninstall"
  SetRegView 64
  SetShellVarContext all
  StrCpy $0 ""
  ${IfNot} ${Silent}
    MessageBox MB_ICONQUESTION|MB_YESNO|MB_DEFBUTTON2 "Quitar tambien la clave de emparejamiento y la configuracion del NVR? (las grabaciones NUNCA se borran). Si elige No, al reinstalar el NVR conserva su clave." IDNO +2
      StrCpy $0 "-BorrarDatos"
  ${EndIf}
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\omniguard-nvr.ps1" -Accion Desinstalar $0'
  Delete "$SMPROGRAMS\OmniGuard NVR\Ver clave del NVR.lnk"
  Delete "$SMPROGRAMS\OmniGuard NVR\Desinstalar OmniGuard NVR.lnk"
  RMDir "$SMPROGRAMS\OmniGuard NVR"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\OmniGuardNVR"
  DeleteRegKey HKLM "Software\OmniGuardNVR"
  RMDir /r "$INSTDIR"
SectionEnd
