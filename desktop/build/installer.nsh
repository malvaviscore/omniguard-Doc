; OmniGuard - personalización del instalador NSIS (electron-builder, perMachine).
; Codificación: UTF-8 con BOM (NSIS Unicode solo reconoce UTF-8 si lleva BOM).
;
; Modos:  "server" = Servidor + Cliente   |   "client" = Solo Cliente
; Instalación desatendida:  OmniGuard-Setup-1.7.0.exe /S /MODE=server   (o /MODE=client)
;   Sin /MODE: se usa el modo del registro (HKLM\Software\OmniControl\InstallMode); si no hay registro y
;   ya había una instalación previa o es silenciosa, "client"; si es interactiva y nueva, "server".
; Módulos (solo servidor):  /MODULES=alarms,automations,access,credentials,reports,telephony  (/MODULES=none = ninguno)
;   Sin /MODULES se conserva la elección guardada; instalación nueva: todos salvo telephony.
; Telefonía (solo servidor y con el módulo telephony):  /TELEFONIA=existente|instalar|despues  /TELEFONIA_HOST=<ip>
;   Sin /TELEFONIA: despues. Conectar con otro Asterisk no se admite por línea de comandos (llevaría la clave).
; Solo Cliente: si junto al instalador está OmniGuard-CA.crt (o con /CA=<ruta>) se instala esa autoridad
;   certificadora para confiar en https://<servidor> (en modo silencioso, sin preguntar).
; Desinstalación desatendida:  Uninstall OmniGuard.exe /S [/DELETEDATA]   (sin /DELETEDATA se conservan los datos)

!include nsDialogs.nsh
!include LogicLib.nsh
!include FileFunc.nsh

!ifndef OMNI_DATA_DIR
  !define OMNI_DATA_DIR "%ProgramData%\OmniControl\data"
!endif
!ifndef OMNI_SERVIDOR_PS1
  !define OMNI_SERVIDOR_PS1 "${PROJECT_DIR}\..\packaging\recursos\omnicontrol-servidor.ps1"
!endif
!define OMNI_PS '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass'

!ifndef BUILD_UNINSTALLER
  Var omniMode
  Var omniRadioServer
  Var omniRadioClient
  ; Módulos opcionales elegidos (1/0) y sus casillas
  Var omniHabiaDatos   ; 1 = ya había una base de datos (actualización o reinstalación)
  Var omniModAlarms
  Var omniModAutomations
  Var omniModAccess
  Var omniModCredentials
  Var omniModReports
  Var omniModTelephony
  Var omniChkAlarms
  Var omniChkAutomations
  Var omniChkAccess
  Var omniChkCredentials
  Var omniChkReports
  Var omniChkTelephony
  ; Telefonía. La contraseña ARI no se guarda en variables: solo en un archivo de $PLUGINSDIR.
  Var omniTelApto      ; 1 = este Windows puede alojar Asterisk (Windows 11 22H2, compilación 22621, o posterior)
  Var omniTelActiva    ; 1 = actualización con telefonía ya activa
  Var omniTelModo      ; "" sin elegir | instalar | existente | otro | despues
  Var omniTelHost
  Var omniTelUrl
  Var omniTelUser
  Var omniTelDistro    ; 1 = existe la distro OmniGuard-Asterisk
  Var omniTelMisma     ; "" sin comprobar | 1 = cuenta elevada igual a la de la sesión | 0
  Var omniScript       ; 1 = script extraído en $PLUGINSDIR (protegido)
  Var omniRbInstalar
  Var omniRbExistente
  Var omniRbOtro
  Var omniRbDespues
  Var omniTxtUrl
  Var omniTxtUser
  Var omniTxtClave
  Var omniBtnProbar
  Var omniTxtHost
!endif

; ---------------------------------------------------------------- Instalador
!macro customInit
  StrCpy $omniMode ""
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/MODE=" $R1
  ${IfNot} ${Errors}
    ${If} $R1 == "server"
    ${OrIf} $R1 == "client"
      StrCpy $omniMode $R1
    ${EndIf}
  ${EndIf}
  ${If} $omniMode == ""
    ReadRegStr $R2 HKLM "Software\OmniControl" "InstallMode"
    ${If} $R2 == "server"
    ${OrIf} $R2 == "client"
      StrCpy $omniMode $R2
    ${EndIf}
  ${EndIf}
  ${If} $omniMode == ""
    ReadRegStr $R2 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    ReadRegStr $R3 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $R2 != ""
    ${OrIf} $R3 != ""
      StrCpy $omniMode "client"   ; instalación previa (1.3.x) sin servidor
    ${ElseIf} ${Silent}
      StrCpy $omniMode "client"   ; desatendida sin /MODE: comportamiento clásico
    ${Else}
      StrCpy $omniMode "server"
    ${EndIf}
  ${EndIf}
  Call omniInicioModulos
  Call omniInicioTelefonia
!macroend

; Casillas de la página Módulos (fija = siempre incluida)
!macro omniCasillaFija y texto
  ${NSD_CreateCheckbox} 0 ${y} 46% 10u "${texto}"
  Pop $0
  ${NSD_Check} $0
  EnableWindow $0 0
!macroend

!macro omniCasilla var y texto valor
  ${NSD_CreateCheckbox} 48% ${y} 52% 10u "${texto}"
  Pop ${var}
  ${If} ${valor} == 1
    ${NSD_Check} ${var}
  ${EndIf}
  ${NSD_OnClick} ${var} omniModClick
!macroend

!macro customPageAfterChangeDir
  Page custom OmniModePageCreate OmniModePageLeave
  Page custom OmniModulosPageCreate OmniModulosPageLeave
  Page custom OmniTelPageCreate OmniTelPageLeave

  Function OmniModePageCreate
    !insertmacro MUI_HEADER_TEXT "Modo de instalación" "Elija qué se instala en este equipo."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateRadioButton} 0 8u 100% 12u "Servidor + Cliente"
    Pop $omniRadioServer
    ${NSD_CreateLabel} 12u 22u 95% 36u "Instala la aplicación de escritorio y el servidor OmniGuard como servicios de Windows (consola web, MQTT y video). Elija esta opción en el equipo que hará de servidor. Se abren los puertos 80, 443, 3443, 3000, 1883, 8883, 8889 y 8189 en el firewall (redes privadas y de dominio)."
    Pop $0
    ${NSD_CreateRadioButton} 0 66u 100% 12u "Solo Cliente"
    Pop $omniRadioClient
    ${NSD_CreateLabel} 12u 80u 95% 24u "Instala solamente la aplicación de escritorio. Al abrirla se pedirá la dirección de un servidor OmniGuard existente."
    Pop $0

    ${If} $omniMode == "client"
      ${NSD_Check} $omniRadioClient
    ${Else}
      ${NSD_Check} $omniRadioServer
    ${EndIf}
    nsDialogs::Show
  FunctionEnd

  Function OmniModePageLeave
    ${NSD_GetState} $omniRadioServer $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $omniMode "server"
    ${Else}
      StrCpy $omniMode "client"
      ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Services\OmniControlServer" "ImagePath"
      ${If} $0 != ""
        MessageBox MB_YESNO|MB_ICONQUESTION "Ya hay un servidor OmniGuard instalado en este equipo.$\r$\n$\r$\nSi continúa con «Solo Cliente» se quitará el servidor (servicios y reglas de firewall). La base de datos y la licencia NO se borran.$\r$\n$\r$\n¿Quitar el servidor?" IDYES omniQuitarSi
        Abort
        omniQuitarSi:
      ${EndIf}
    ${EndIf}
  FunctionEnd

  ; ------------------------------------------------------------ Módulos

  ; $R3 = lista separada por comas. Deja en 1 solo las claves conocidas (y sus requisitos).
  Function omniAplicarLista
    StrCpy $omniModAlarms 0
    StrCpy $omniModAutomations 0
    StrCpy $omniModAccess 0
    StrCpy $omniModCredentials 0
    StrCpy $omniModReports 0
    StrCpy $omniModTelephony 0
    StrCpy $R4 ""   ; palabra
    StrCpy $R5 0    ; posición
    StrLen $R6 $R3
    ${Do}
      StrCpy $R7 $R3 1 $R5
      ${If} $R7 == ""
      ${OrIf} $R7 == ","
      ${OrIf} $R7 == " "
      ${OrIf} $R7 == ";"
      ${OrIf} $R7 == '"'
      ${OrIf} $R7 == "$\t"
      ${OrIf} $R7 == "$\r"
      ${OrIf} $R7 == "$\n"
      ${OrIf} $R7 == "ï"    ; BOM UTF-8 leído como ANSI
      ${OrIf} $R7 == "»"
      ${OrIf} $R7 == "¿"
        ${If} $R4 == "alarms"
          StrCpy $omniModAlarms 1
        ${ElseIf} $R4 == "automations"
          StrCpy $omniModAutomations 1
        ${ElseIf} $R4 == "access"
          StrCpy $omniModAccess 1
        ${ElseIf} $R4 == "credentials"
          StrCpy $omniModCredentials 1
        ${ElseIf} $R4 == "reports"
          StrCpy $omniModReports 1
        ${ElseIf} $R4 == "telephony"
          StrCpy $omniModTelephony 1
        ${EndIf}
        StrCpy $R4 ""
      ${Else}
        StrCpy $R4 "$R4$R7"
      ${EndIf}
      IntOp $R5 $R5 + 1
    ${LoopUntil} $R5 > $R6
    ${If} $omniModAutomations == 1
      StrCpy $omniModAlarms 1
    ${EndIf}
    ${If} $omniModCredentials == 1
      StrCpy $omniModAccess 1
    ${EndIf}
  FunctionEnd

  ; Premarcado: /MODULES, elección guardada, actualización sin elección (todos), instalación nueva (sin telephony).
  Function omniInicioModulos
    ExpandEnvStrings $R2 "${OMNI_DATA_DIR}"
    StrCpy $omniTelActiva 0
    StrCpy $omniHabiaDatos 0
    ${If} ${FileExists} "$R2\omnicontrol.db"
      StrCpy $omniHabiaDatos 1
    ${EndIf}
    ${If} ${FileExists} "$R2\modulos-activos.txt"
      StrCpy $R3 ""
      ClearErrors
      FileOpen $R8 "$R2\modulos-activos.txt" r
      ${IfNot} ${Errors}
        FileRead $R8 $R3
        FileClose $R8
      ${EndIf}
    ${ElseIf} ${FileExists} "$R2\omnicontrol.db"
      StrCpy $R3 "alarms,automations,access,credentials,reports,telephony"
    ${Else}
      StrCpy $R3 "alarms,automations,access,credentials,reports"
    ${EndIf}
    Call omniAplicarLista
    ${If} ${FileExists} "$R2\omnicontrol.db"
    ${AndIf} $omniModTelephony == 1
      StrCpy $omniTelActiva 1
    ${EndIf}

    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "/MODULES=" $R1
    ${IfNot} ${Errors}
      StrCpy $R3 $R1
      Call omniAplicarLista
    ${EndIf}
  FunctionEnd

  ; $R3 <- "alarms,access,..." o "none"
  Function omniListaModulos
    StrCpy $R3 ""
    ${If} $omniModAlarms == 1
      StrCpy $R3 "$R3,alarms"
    ${EndIf}
    ${If} $omniModAutomations == 1
      StrCpy $R3 "$R3,automations"
    ${EndIf}
    ${If} $omniModAccess == 1
      StrCpy $R3 "$R3,access"
    ${EndIf}
    ${If} $omniModCredentials == 1
      StrCpy $R3 "$R3,credentials"
    ${EndIf}
    ${If} $omniModReports == 1
      StrCpy $R3 "$R3,reports"
    ${EndIf}
    ${If} $omniModTelephony == 1
      StrCpy $R3 "$R3,telephony"
    ${EndIf}
    ${If} $R3 == ""
      StrCpy $R3 "none"
    ${Else}
      StrCpy $R3 $R3 "" 1
    ${EndIf}
  FunctionEnd

  Function OmniModulosPageCreate
    ${If} $omniMode != "server"
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Módulos" "Elija qué funciones se usarán en este servidor."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0 0 46% 10u "Siempre incluidos"
    Pop $0
    !insertmacro omniCasillaFija 12u "Video en vivo"
    !insertmacro omniCasillaFija 24u "Grabación"
    !insertmacro omniCasillaFija 36u "Mapas"
    !insertmacro omniCasillaFija 48u "Dispositivos CCTV (cámaras y NVR)"
    ${NSD_CreateCheckbox} 0 60u 46% 28u "Usuarios, auditoría, respaldo, seguridad, licencia y monitoreo"
    Pop $0
    ${NSD_AddStyle} $0 ${BS_MULTILINE}
    ${NSD_Check} $0
    EnableWindow $0 0

    ${NSD_CreateLabel} 48% 0 52% 10u "A elección"
    Pop $0
    !insertmacro omniCasilla $omniChkAlarms 12u "Alarmas y protocolos" $omniModAlarms
    !insertmacro omniCasilla $omniChkAutomations 24u "Automatizaciones (requiere Alarmas)" $omniModAutomations
    !insertmacro omniCasilla $omniChkAccess 36u "Control de acceso y lector de tarjetas" $omniModAccess
    !insertmacro omniCasilla $omniChkCredentials 48u "Acreditaciones (requiere Acceso)" $omniModCredentials
    !insertmacro omniCasilla $omniChkReports 60u "Informes" $omniModReports
    !insertmacro omniCasilla $omniChkTelephony 72u "Telefonía e intercomunicadores" $omniModTelephony

    ${NSD_CreateLabel} 0 100u 100% 30u "Los programas se copian completos: elegir un módulo lo activa o desactiva. Puede cambiarlo después desde la página Módulos (solo Administrador). Desactivar un módulo no borra sus datos."
    Pop $0
    nsDialogs::Show
  FunctionEnd

  ; Marcar un dependiente marca su requisito; desmarcar el requisito desmarca al dependiente.
  Function omniModClick
    Pop $0
    ${NSD_GetState} $0 $1
    ${If} $0 == $omniChkAutomations
    ${AndIf} $1 == ${BST_CHECKED}
      ${NSD_Check} $omniChkAlarms
    ${ElseIf} $0 == $omniChkAlarms
    ${AndIf} $1 != ${BST_CHECKED}
      ${NSD_Uncheck} $omniChkAutomations
    ${ElseIf} $0 == $omniChkCredentials
    ${AndIf} $1 == ${BST_CHECKED}
      ${NSD_Check} $omniChkAccess
    ${ElseIf} $0 == $omniChkAccess
    ${AndIf} $1 != ${BST_CHECKED}
      ${NSD_Uncheck} $omniChkCredentials
    ${EndIf}
    Call OmniModulosPageLeave
  FunctionEnd

  ; Se guarda con cada clic, así volver atrás conserva lo elegido.
  Function OmniModulosPageLeave
    ${NSD_GetState} $omniChkAlarms $omniModAlarms
    ${NSD_GetState} $omniChkAutomations $omniModAutomations
    ${NSD_GetState} $omniChkAccess $omniModAccess
    ${NSD_GetState} $omniChkCredentials $omniModCredentials
    ${NSD_GetState} $omniChkReports $omniModReports
    ${NSD_GetState} $omniChkTelephony $omniModTelephony
  FunctionEnd

  ; ------------------------------------------------------------ Telefonía

  Function omniInicioTelefonia
    StrCpy $omniTelApto 0
    ReadRegStr $R0 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentBuildNumber"
    ${If} $R0 >= 22621
      StrCpy $omniTelApto 1
    ${EndIf}
    StrCpy $omniTelModo ""
    StrCpy $omniTelHost ""
    StrCpy $omniTelUrl "http://"
    StrCpy $omniTelUser ""
    StrCpy $omniTelMisma ""
    StrCpy $omniScript 0
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "/TELEFONIA=" $R1
    ${IfNot} ${Errors}
      ${If} $R1 == "existente"
      ${OrIf} $R1 == "instalar"
        StrCpy $omniTelModo $R1
      ${Else}
        StrCpy $omniTelModo "despues"
      ${EndIf}
    ${EndIf}
    ClearErrors
    ${GetOptions} $R0 "/TELEFONIA_HOST=" $R1
    ${IfNot} ${Errors}
      StrCpy $omniTelHost $R1
    ${EndIf}
    ${If} ${Silent}
    ${AndIf} $omniTelModo == ""
      StrCpy $omniTelModo "despues"
    ${EndIf}
  FunctionEnd

  ; Extrae el script del servidor a $PLUGINSDIR, dejando la carpeta solo para Administradores y SYSTEM
  ; (ahí va también el archivo con la contraseña ARI). $omniScript = 1 si quedó listo.
  Function omniPrepararScript
    ${If} $omniScript == 1
      Return
    ${EndIf}
    InitPluginsDir
    UserInfo::GetAccountType
    Pop $0
    ${If} $0 == "Admin"
      nsExec::Exec '"$SYSDIR\icacls.exe" "$PLUGINSDIR" /inheritance:r /grant:r *S-1-5-32-544:(OI)(CI)F *S-1-5-18:(OI)(CI)F'
      Pop $0
      ${If} $0 != 0
        Return
      ${EndIf}
      nsExec::Exec '"$SYSDIR\icacls.exe" "$PLUGINSDIR" /setowner *S-1-5-32-544'
      Pop $0
      ${If} $0 != 0
        Return
      ${EndIf}
    ${EndIf}
    Delete "$PLUGINSDIR\omniguard-servidor.ps1"
    File "/oname=$PLUGINSDIR\omniguard-servidor.ps1" "${OMNI_SERVIDOR_PS1}"
    StrCpy $omniScript 1
  FunctionEnd

  Function omniBuscarDistro
    StrCpy $omniTelDistro 0
    StrCpy $1 0
    ${Do}
      EnumRegKey $2 HKCU "Software\Microsoft\Windows\CurrentVersion\Lxss" $1
      ${If} $2 == ""
        ${ExitDo}
      ${EndIf}
      ReadRegStr $3 HKCU "Software\Microsoft\Windows\CurrentVersion\Lxss\$2" "DistributionName"
      ${If} $3 == "OmniGuard-Asterisk"
        StrCpy $omniTelDistro 1
        ${ExitDo}
      ${EndIf}
      IntOp $1 $1 + 1
    ${Loop}
  FunctionEnd

  ; $R0 = texto -> $R1 = 1 si es una IPv4 válida (InetPton exige las cuatro partes en decimal)
  Function omniValidarIp
    System::Call 'ws2_32::InetPtonW(i 2, w R0, *i .r2) i .r1'
    StrCpy $R1 $1
  FunctionEnd

  ; $R0 = URL -> $R1 = 1 si es http(s)://equipo[:puerto][/ruta] sin espacios ni otros caracteres
  Function omniValidarUrl
    StrCpy $R1 0
    StrCpy $1 $R0 7
    ${If} $1 == "http://"
      StrCpy $2 $R0 "" 7
    ${Else}
      StrCpy $1 $R0 8
      ${If} $1 != "https://"
        Return
      ${EndIf}
      StrCpy $2 $R0 "" 8
    ${EndIf}
    StrCpy $1 $2 1
    ${If} $1 == ""
    ${OrIf} $1 == "/"
    ${OrIf} $1 == ":"
      Return
    ${EndIf}
    StrLen $3 $2
    StrCpy $4 0
    ${DoWhile} $4 < $3
      StrCpy $5 $2 1 $4
      StrCpy $6 0
      StrCpy $7 0
      ${Do}
        StrCpy $8 "abcdefghijklmnopqrstuvwxyz0123456789.-_:/[]" 1 $7
        ${If} $8 == ""
          ${ExitDo}
        ${EndIf}
        ${If} $8 == $5
          StrCpy $6 1
          ${ExitDo}
        ${EndIf}
        IntOp $7 $7 + 1
      ${Loop}
      ${If} $6 == 0
        Return
      ${EndIf}
      IntOp $4 $4 + 1
    ${Loop}
    StrCpy $R1 1
  FunctionEnd

  ; Escribe url/usuario/clave en $R9 (UTF-16 con BOM, admite cualquier carácter). La clave llega en $R8.
  Function omniEscribirDatos
    ClearErrors
    FileOpen $1 "$R9" w
    ${IfNot} ${Errors}
      FileWriteUTF16LE /BOM $1 "url=$omniTelUrl$\r$\n"
      FileWriteUTF16LE $1 "usuario=$omniTelUser$\r$\n"
      FileWriteUTF16LE $1 "clave=$R8$\r$\n"
      FileClose $1
    ${EndIf}
  FunctionEnd

  ; Recupera la contraseña escrita antes (al volver a la página) sin dejarla en variables.
  Function omniRestaurarClave
    ClearErrors
    FileOpen $1 "$PLUGINSDIR\omniguard-tel.txt" r
    ${If} ${Errors}
      Return
    ${EndIf}
    ${Do}
      ClearErrors
      FileReadUTF16LE $1 $R8
      ${If} ${Errors}
        ${ExitDo}
      ${EndIf}
      StrCpy $2 $R8 6
      ${If} $2 == "clave="
        StrCpy $R8 $R8 "" 6
        ${Do}
          StrCpy $2 $R8 1 -1
          ${If} $2 == "$\r"
          ${OrIf} $2 == "$\n"
            StrCpy $R8 $R8 -1
          ${Else}
            ${ExitDo}
          ${EndIf}
        ${Loop}
        ${NSD_SetText} $omniTxtClave $R8
        ${ExitDo}
      ${EndIf}
    ${Loop}
    FileClose $1
    StrCpy $R8 ""
  FunctionEnd

  Function omniTelRefrescar
    StrCpy $1 0
    ${If} $omniTelModo == "otro"
      StrCpy $1 1
    ${EndIf}
    EnableWindow $omniTxtUrl $1
    EnableWindow $omniTxtUser $1
    EnableWindow $omniTxtClave $1
    EnableWindow $omniBtnProbar $1
    StrCpy $1 1
    ${If} $omniTelModo == "despues"
      StrCpy $1 0
    ${EndIf}
    EnableWindow $omniTxtHost $1
  FunctionEnd

  Function omniTelClick
    Pop $0
    ${If} $0 == $omniRbInstalar
      StrCpy $omniTelModo "instalar"
    ${ElseIf} $0 == $omniRbExistente
      StrCpy $omniTelModo "existente"
    ${ElseIf} $0 == $omniRbOtro
      StrCpy $omniTelModo "otro"
    ${Else}
      StrCpy $omniTelModo "despues"
    ${EndIf}
    Call omniTelRefrescar
  FunctionEnd

  ; Guarda lo escrito (para volver atrás y para instalar). La contraseña va al archivo, no a una variable.
  Function omniTelGuardar
    ${NSD_GetText} $omniTxtHost $omniTelHost
    ${NSD_GetText} $omniTxtUrl $omniTelUrl
    ${NSD_GetText} $omniTxtUser $omniTelUser
    Delete "$PLUGINSDIR\omniguard-tel.txt"
    ${NSD_GetText} $omniTxtClave $R8
    ${If} $R8 != ""
    ${AndIf} $omniScript == 1
      StrCpy $R9 "$PLUGINSDIR\omniguard-tel.txt"
      Call omniEscribirDatos
    ${EndIf}
    StrCpy $R8 ""
  FunctionEnd

  Function omniTelProbar
    Pop $0
    ${NSD_GetText} $omniTxtUrl $omniTelUrl
    ${NSD_GetText} $omniTxtUser $omniTelUser
    StrCpy $R0 $omniTelUrl
    Call omniValidarUrl
    ${If} $R1 != 1
      MessageBox MB_OK|MB_ICONEXCLAMATION "Escriba la dirección completa, por ejemplo http://192.168.1.20:8088"
      Return
    ${EndIf}
    ${NSD_GetText} $omniTxtClave $R8
    ${If} $omniTelUser == ""
    ${OrIf} $R8 == ""
      StrCpy $R8 ""
      MessageBox MB_OK|MB_ICONEXCLAMATION "Escriba el usuario y la contraseña de ARI."
      Return
    ${EndIf}
    ${If} $omniScript != 1
      StrCpy $R8 ""
      MessageBox MB_OK|MB_ICONEXCLAMATION "No se pudo preparar una carpeta temporal protegida; no se prueba la conexión."
      Return
    ${EndIf}
    StrCpy $R9 "$PLUGINSDIR\omniguard-prueba.txt"
    Call omniEscribirDatos
    StrCpy $R8 ""
    ${NSD_SetText} $omniBtnProbar "Probando..."
    EnableWindow $omniBtnProbar 0
    ${DisableX64FSRedirection}
    nsExec::Exec /TIMEOUT=60000 '${OMNI_PS} -File "$PLUGINSDIR\omniguard-servidor.ps1" -Accion ProbarTelefonia -ArchivoDatos "$PLUGINSDIR\omniguard-prueba.txt"'
    Pop $0
    ${EnableX64FSRedirection}
    Delete "$PLUGINSDIR\omniguard-prueba.txt"
    ${NSD_SetText} $omniBtnProbar "Probar conexión"
    EnableWindow $omniBtnProbar 1
    ${If} $0 == 0
      MessageBox MB_OK|MB_ICONINFORMATION "Conexión correcta con Asterisk."
    ${ElseIf} $0 == 3
      MessageBox MB_OK|MB_ICONEXCLAMATION "Asterisk rechazó el usuario o la contraseña de ARI."
    ${ElseIf} $0 == 4
      MessageBox MB_OK|MB_ICONEXCLAMATION "No hay respuesta en esa dirección. Revise la IP, el puerto y el firewall del equipo con Asterisk (con https, el certificado debe ser válido)."
    ${ElseIf} $0 == 5
      MessageBox MB_OK|MB_ICONEXCLAMATION "Algo responde en esa dirección, pero no es la interfaz ARI de Asterisk."
    ${Else}
      MessageBox MB_OK|MB_ICONEXCLAMATION "No se pudo ejecutar la prueba (código $0)."
    ${EndIf}
  FunctionEnd

  Function OmniTelPageCreate
    ${If} $omniMode != "server"
    ${OrIf} $omniModTelephony != 1
      Abort
    ${EndIf}
    Call omniPrepararScript
    ${If} $omniTelMisma == ""
      StrCpy $omniTelMisma 1
      ${If} $omniScript == 1
        ${DisableX64FSRedirection}
        nsExec::ExecToStack /TIMEOUT=60000 '${OMNI_PS} -File "$PLUGINSDIR\omniguard-servidor.ps1" -Accion InfoTelefonia'
        Pop $0
        Pop $1
        ${EnableX64FSRedirection}
        ${If} $0 == 6
          StrCpy $omniTelMisma 0
        ${EndIf}
        ${If} $0 == 0
        ${OrIf} $0 == 6
          ${If} $omniTelHost == ""
            ; primera línea de la salida, sin el salto
            ${Do}
              StrCpy $2 $1 1 -1
              ${If} $2 == "$\r"
              ${OrIf} $2 == "$\n"
              ${OrIf} $2 == " "
                StrCpy $1 $1 -1
              ${Else}
                ${ExitDo}
              ${EndIf}
            ${Loop}
            StrCpy $omniTelHost $1
          ${EndIf}
        ${EndIf}
      ${EndIf}
    ${EndIf}
    Call omniBuscarDistro

    ${If} $omniTelModo == ""
      StrCpy $omniTelModo "despues"
      ${If} $omniTelActiva != 1
      ${AndIf} $omniTelDistro == 1
        StrCpy $omniTelModo "existente"
      ${EndIf}
    ${EndIf}
    ${If} $omniTelModo == "existente"
    ${AndIf} $omniTelDistro != 1
      StrCpy $omniTelModo "despues"
    ${EndIf}
    ${If} $omniTelMisma == 0
      ${If} $omniTelModo == "instalar"
      ${OrIf} $omniTelModo == "existente"
        StrCpy $omniTelModo "despues"
      ${EndIf}
    ${EndIf}

    !insertmacro MUI_HEADER_TEXT "Telefonía" "Intercomunicadores SIP: elija cómo se conecta OmniGuard con Asterisk."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_OnBack} omniTelGuardar

    ; Las cuatro opciones primero: forman un solo grupo
    ${NSD_CreateRadioButton} 0 0 100% 10u "Instalar Asterisk en este equipo (se descarga de Internet)"
    Pop $omniRbInstalar
    ${NSD_AddStyle} $omniRbInstalar ${WS_GROUP}
    ${If} $omniTelDistro == 1
      ${NSD_SetText} $omniRbInstalar "Reinstalar Asterisk en este equipo (ya está instalado)"
    ${EndIf}
    ${NSD_CreateRadioButton} 0 11u 100% 10u "Usar el Asterisk de OmniGuard que ya está en este equipo"
    Pop $omniRbExistente
    ${NSD_CreateRadioButton} 0 22u 100% 10u "Conectar con otro Asterisk"
    Pop $omniRbOtro
    ${NSD_CreateRadioButton} 0 62u 100% 10u "Configurar después, desde la página Telefonía"
    Pop $omniRbDespues

    ${NSD_CreateLabel} 12u 35u 42u 10u "Dirección:"
    Pop $0
    ${NSD_CreateText} 56u 33u 150u 12u "$omniTelUrl"
    Pop $omniTxtUrl
    ${NSD_CreateButton} -86u 33u 86u 12u "Probar conexión"
    Pop $omniBtnProbar
    ${NSD_OnClick} $omniBtnProbar omniTelProbar
    ${NSD_CreateLabel} 12u 49u 42u 10u "Usuario:"
    Pop $0
    ${NSD_CreateText} 56u 47u 70u 12u "$omniTelUser"
    Pop $omniTxtUser
    ${NSD_CreateLabel} 132u 49u 44u 10u "Contraseña:"
    Pop $0
    ${NSD_CreatePassword} 178u 47u -178u 12u ""
    Pop $omniTxtClave
    SendMessage $omniTxtClave ${EM_SETLIMITTEXT} 200 0
    Call omniRestaurarClave

    ${NSD_CreateLabel} 0 78u 170u 10u "IP de este servidor para los intercomunicadores:"
    Pop $0
    ${NSD_CreateText} 174u 76u 80u 12u "$omniTelHost"
    Pop $omniTxtHost

    ${If} $omniTelApto == 0
      StrCpy $1 "Este Windows no puede alojar Asterisk: hace falta Windows 11 22H2 o posterior. Instale Asterisk en otro equipo (Linux) y elija «Conectar con otro Asterisk»."
    ${ElseIf} $omniTelMisma == 0
      StrCpy $1 "Las dos primeras opciones no están disponibles: los permisos de administrador son de otra cuenta que la de la sesión abierta, y Asterisk quedaría en esa otra cuenta."
    ${Else}
      StrCpy $1 "Asterisk en este equipo se inicia cuando usted inicia sesión en Windows: tras un corte de luz, la telefonía vuelve al iniciar su sesión."
    ${EndIf}
    ${NSD_CreateLabel} 0 94u 100% 46u "$1$\r$\n$\r$\nSi la telefonía falla, OmniGuard queda instalado igual: puede reintentar o configurarla después desde la página Telefonía."
    Pop $0

    ${If} $omniTelDistro != 1
      ShowWindow $omniRbExistente ${SW_HIDE}
    ${EndIf}
    ${If} $omniTelApto == 0
      EnableWindow $omniRbInstalar 0
      ${If} $omniTelModo == "instalar"
        StrCpy $omniTelModo "despues"
      ${EndIf}
    ${EndIf}
    ${If} $omniTelMisma == 0
      EnableWindow $omniRbInstalar 0
      EnableWindow $omniRbExistente 0
    ${EndIf}
    ${If} $omniTelModo == "instalar"
      ${NSD_Check} $omniRbInstalar
    ${ElseIf} $omniTelModo == "existente"
      ${NSD_Check} $omniRbExistente
    ${ElseIf} $omniTelModo == "otro"
      ${NSD_Check} $omniRbOtro
    ${Else}
      ${NSD_Check} $omniRbDespues
    ${EndIf}
    ${NSD_OnClick} $omniRbInstalar omniTelClick
    ${NSD_OnClick} $omniRbExistente omniTelClick
    ${NSD_OnClick} $omniRbOtro omniTelClick
    ${NSD_OnClick} $omniRbDespues omniTelClick
    Call omniTelRefrescar
    nsDialogs::Show
  FunctionEnd

  Function OmniTelPageLeave
    Call omniTelGuardar
    ${If} $omniTelModo == "despues"
      Return
    ${EndIf}
    StrCpy $R0 $omniTelHost
    Call omniValidarIp
    ${If} $R1 != 1
      MessageBox MB_OK|MB_ICONEXCLAMATION "Escriba la IP de este servidor, por ejemplo 192.168.1.10"
      Abort
    ${EndIf}
    ${If} $omniTelModo == "otro"
      ${If} $omniScript != 1
        MessageBox MB_OK|MB_ICONEXCLAMATION "No se pudo preparar una carpeta temporal protegida para la contraseña. Elija «Configurar después»."
        Abort
      ${EndIf}
      StrCpy $R0 $omniTelUrl
      Call omniValidarUrl
      ${If} $R1 != 1
        MessageBox MB_OK|MB_ICONEXCLAMATION "Escriba la dirección completa de Asterisk, por ejemplo http://192.168.1.20:8088"
        Abort
      ${EndIf}
      ${If} $omniTelUser == ""
      ${OrIfNot} ${FileExists} "$PLUGINSDIR\omniguard-tel.txt"
        MessageBox MB_OK|MB_ICONEXCLAMATION "Escriba el usuario y la contraseña de ARI, o elija «Configurar después»."
        Abort
      ${EndIf}
    ${ElseIf} $omniTelModo == "instalar"
      MessageBox MB_YESNO|MB_ICONEXCLAMATION "Instalar Asterisk:$\r$\n$\r$\n- Descarga de Internet Ubuntu (verificado) y Asterisk; puede tardar varios minutos.$\r$\n- Cambia el archivo .wslconfig (se guarda una copia).$\r$\n- DETIENE las demás distribuciones de WSL que estén abiertas.$\r$\n- Si falta WSL, habrá que reiniciar Windows y la configuración seguirá al iniciar sesión.$\r$\n$\r$\n¿Continuar?" IDYES omniTelSeguir
      Abort
      omniTelSeguir:
    ${EndIf}
  FunctionEnd

  ; Se ejecuta tras instalar el servidor. Deja en $R9 el aviso para el usuario ("" = nada que avisar).
  Function omniConfigurarTelefonia
    StrCpy $R9 ""
    ${If} $omniModTelephony != 1
    ${OrIf} $omniTelModo == ""
    ${OrIf} $omniTelModo == "despues"
      Delete "$PLUGINSDIR\omniguard-tel.txt"
      Return
    ${EndIf}
    StrCpy $R8 '-Accion ConfigurarTelefonia -Modo $omniTelModo'
    ${If} $omniTelHost != ""
      StrCpy $R0 $omniTelHost
      Call omniValidarIp
      ${If} $R1 != 1
        StrCpy $R9 "La telefonía no se configuró: la IP indicada no es válida."
        DetailPrint "$R9"
        Delete "$PLUGINSDIR\omniguard-tel.txt"
        Return
      ${EndIf}
      StrCpy $R8 '$R8 -HostPublico $omniTelHost'
    ${EndIf}
    ${If} $omniTelModo == "otro"
      StrCpy $R8 '$R8 -ArchivoDatos "$PLUGINSDIR\omniguard-tel.txt"'
    ${EndIf}
    Delete "$PLUGINSDIR\omniguard-motivo.txt"
    StrCpy $R8 '$R8 -ArchivoMotivo "$PLUGINSDIR\omniguard-motivo.txt"'
    DetailPrint "Configurando la telefonía (puede tardar varios minutos)..."
    ${DisableX64FSRedirection}
    nsExec::ExecToLog '${OMNI_PS} -File "$INSTDIR\resources\server\omnicontrol-servidor.ps1" $R8'
    Pop $R7
    ${EnableX64FSRedirection}
    Delete "$PLUGINSDIR\omniguard-tel.txt"
    ${If} $R7 == 0
      DetailPrint "Telefonía configurada."
    ${ElseIf} $R7 == 10
      StrCpy $R9 "Para terminar la telefonía hay que REINICIAR Windows. La configuración sigue sola al iniciar sesión."
    ${ElseIf} $R7 == 6
      StrCpy $R9 "La telefonía no se configuró: los permisos de administrador son de otra cuenta que la de la sesión abierta. Puede configurarla después desde la página Telefonía."
    ${Else}
      StrCpy $R0 "Código $R7."
      ClearErrors
      FileOpen $R1 "$PLUGINSDIR\omniguard-motivo.txt" r
      ${IfNot} ${Errors}
        FileRead $R1 $R0
        FileClose $R1
      ${EndIf}
      StrCpy $R9 "La telefonía no quedó configurada.$\r$\n$\r$\nMotivo: $R0$\r$\n$\r$\nEl resto de OmniGuard está instalado. Puede reintentar ejecutando de nuevo el instalador o configurarla después desde la página Telefonía."
    ${EndIf}
    ${If} $R9 != ""
      DetailPrint "$R9"
    ${EndIf}
  FunctionEnd
!macroend

!macro customInstall
  WriteRegStr HKLM "Software\OmniControl" "InstallMode" "$omniMode"
  ${If} $omniMode == "server"
    DetailPrint "Instalando el servidor OmniGuard (servicios, datos y firewall)..."
    Call omniListaModulos
    ${DisableX64FSRedirection}
    nsExec::ExecToLog '${OMNI_PS} -File "$INSTDIR\resources\server\omnicontrol-servidor.ps1" -Accion Instalar -Modulos "$R3"'
    Pop $0
    ${EnableX64FSRedirection}

    ; Configuración por defecto de la app: se conecta sola al servidor local (ver readDefaultConfig en main.cjs)
    FileOpen $1 "$INSTDIR\resources\default-config.json" w
    FileWrite $1 '{"serverUrl":"http://localhost:3000"}'
    FileClose $1

    ${If} $0 != 0
      DetailPrint "El script del servidor terminó con código $0 (ver detalle arriba y C:\ProgramData\OmniControl\logs)."
      ${IfNot} ${Silent}
        MessageBox MB_OK|MB_ICONEXCLAMATION "El servidor se instaló pero no confirmó que esté respondiendo (código $0).$\r$\nRevise los registros en C:\ProgramData\OmniControl\logs."
      ${EndIf}
    ${EndIf}

    ; Telefonía (un fallo solo avisa; 0 = servidor respondiendo, 2 = instalado sin respuesta todavía)
    ${If} $0 == 0
    ${OrIf} $0 == 2
      Call omniConfigurarTelefonia
      ${If} $R9 != ""
      ${AndIfNot} ${Silent}
        MessageBox MB_OK|MB_ICONEXCLAMATION "$R9"
      ${EndIf}
    ${Else}
      Delete "$PLUGINSDIR\omniguard-tel.txt"
    ${EndIf}

    ; Mostrar URL de la consola web e IP LAN
    ExpandEnvStrings $2 "%ProgramData%\OmniControl\install-info.txt"
    ClearErrors
    FileOpen $3 "$2" r
    ${IfNot} ${Errors}
      FileRead $3 $4    ; IP LAN
      FileRead $3 $6    ; consola en este equipo
      FileRead $3 $7    ; desde otros equipos
      FileRead $3 $8    ; dirección segura (vacía si HTTPS no inició)
      FileClose $3
      StrCpy $4 $4 -2   ; quita CRLF
      StrCpy $6 $6 -2
      StrCpy $7 $7 -2
      StrCpy $8 $8 -2
      StrCpy $9 "Consola web: $6$\r$\nDesde otros equipos: $7"
      ${If} $8 != ""
        StrCpy $9 "$9$\r$\nDirección segura: $8"
      ${EndIf}
      DetailPrint "Consola web: $6"
      DetailPrint "IP LAN: $4  ($7)"
      DetailPrint "Dirección segura: $8"
      ${IfNot} ${Silent}
        ${If} $omniHabiaDatos == 1
          StrCpy $5 "Se conservaron sus datos: ingrese con su usuario y contraseña de siempre."
        ${Else}
          StrCpy $5 "Primer ingreso: usuario admin, SIN contraseña. Se le pedirá crear una al entrar."
        ${EndIf}
        MessageBox MB_OK|MB_ICONINFORMATION "Servidor OmniGuard instalado.$\r$\n$\r$\n$9$\r$\nIP LAN: $4$\r$\n$\r$\n$5"
      ${EndIf}
    ${EndIf}
  ${Else}
    ; Solo Cliente: si había servidor, quitarlo (los datos se conservan) y no dejar los binarios del servidor
    ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Services\OmniControlServer" "ImagePath"
    ${If} $0 != ""
      DetailPrint "Quitando el servidor OmniGuard (los datos se conservan)..."
      ${DisableX64FSRedirection}
      nsExec::ExecToLog '${OMNI_PS} -File "$INSTDIR\resources\server\omnicontrol-servidor.ps1" -Accion Desinstalar'
      Pop $0
      ${EnableX64FSRedirection}
    ${EndIf}
    Delete "$INSTDIR\resources\default-config.json"
    RMDir /r "$INSTDIR\resources\server"

    ; Autoridad certificadora del servidor, para confiar en https://<servidor>
    StrCpy $1 "$EXEDIR\OmniGuard-CA.crt"
    ${GetParameters} $R0
    ClearErrors
    ${GetOptions} $R0 "/CA=" $R1
    ${IfNot} ${Errors}
      StrCpy $1 $R1
    ${EndIf}
    ${If} ${FileExists} "$1"
      MessageBox MB_YESNO|MB_ICONQUESTION "¿Instalar la autoridad certificadora de OmniGuard para usar la dirección segura (https) del servidor?$\r$\n$\r$\n$1$\r$\n$\r$\nAcepte solo si el archivo viene de su servidor OmniGuard." /SD IDYES IDNO omniCaFin
      ${DisableX64FSRedirection}
      nsExec::ExecToLog '"$WINDIR\System32\certutil.exe" -addstore -f Root "$1"'
      Pop $0
      ${EnableX64FSRedirection}
      ${If} $0 != 0
        DetailPrint "No se pudo instalar la autoridad certificadora (código $0)."
      ${EndIf}
      omniCaFin:
    ${EndIf}
  ${EndIf}
!macroend

; ---------------------------------------------------------------- Desinstalador
!macro customUnInit
  ; El desinstalador necesita administrador (servicios, firewall, Program Files)
  ${IfNot} ${UAC_IsAdmin}
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONSTOP "Para desinstalar OmniGuard se requieren permisos de administrador.$\r$\nDesinstálelo desde «Aplicaciones instaladas» o ejecútelo como administrador."
    ${EndIf}
    SetErrorLevel 5
    Quit
  ${EndIf}
!macroend
!macro customUnInstall
  ${If} ${FileExists} "$INSTDIR\resources\server\omnicontrol-servidor.ps1"
    ${If} ${isUpdated}
      ; Actualización: solo liberar archivos (parar servicios y quitar la junction); los datos no se tocan
      DetailPrint "Deteniendo el servidor para actualizar..."
      ${DisableX64FSRedirection}
      nsExec::ExecToLog '${OMNI_PS} -File "$INSTDIR\resources\server\omnicontrol-servidor.ps1" -Accion Liberar'
      Pop $0
      ${EnableX64FSRedirection}
    ${Else}
      StrCpy $R5 ""
      ${GetParameters} $R0
      ClearErrors
      ${GetOptions} $R0 "/DELETEDATA" $R1
      ${If} ${Errors}
        ${IfNot} ${Silent}
          MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "¿Eliminar también los datos (base de datos y licencia) en C:\ProgramData\OmniControl?$\r$\n$\r$\nSi elige No, se conservan y podrá reutilizarlos al reinstalar." IDYES omniUnBorrarSi
          Goto omniUnBorrarFin
          omniUnBorrarSi:
          StrCpy $R5 "-BorrarDatos"
          omniUnBorrarFin:
        ${EndIf}
      ${Else}
        StrCpy $R5 "-BorrarDatos"
      ${EndIf}
      DetailPrint "Quitando servicios y reglas de firewall..."
      ${DisableX64FSRedirection}
      nsExec::ExecToLog '${OMNI_PS} -File "$INSTDIR\resources\server\omnicontrol-servidor.ps1" -Accion Desinstalar $R5'
      Pop $0
      ${EnableX64FSRedirection}
    ${EndIf}
  ${EndIf}
  ${IfNot} ${isUpdated}
    DeleteRegKey HKLM "Software\OmniControl"
  ${EndIf}
!macroend
