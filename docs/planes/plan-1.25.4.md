# Plan 1.25.4 — Asterisk en otro equipo, códec y datos de la cámara

Estado: implementada y probada; instaladores verificados y copiados a `brand` (sin instalar).

## Motivo
Instalación en un Windows Server 2022 virtual (sin red «mirrored» de WSL): el instalador ofrecía Asterisk y terminaba en «código 7» sin explicar por qué. Además, una Bosch DINION 3100i no se veía («Códec no soportado») y faltaban la IP y la MAC en Información.

## Cambios
- `tools/asterisk/preparar-asterisk-existente.sh`: prepara un Asterisk ya instalado en Linux. Revisa sin cambiar nada; con `--aplicar` agrega lo que falta con respaldo, comprueba y vuelve atrás si falla; `--deshacer`. Puerto ARI solo para la IP de OmniGuard. No modifica FreePBX/Issabel.
- `tools/asterisk/conectar-omniguard-asterisk.ps1`: enlaza OmniGuard (Windows) con ese Asterisk; pide la clave en pantalla y solo guarda si la conexión funciona.
- Instalador: sin Windows 11 22H2 (compilación 22621) no ofrece instalar Asterisk; si la telefonía falla muestra el motivo y lo anota en `logs\telefonia-instalador.log`. «Conectar con otro Asterisk» guarda como servidor SIP la dirección de ese Asterisk (antes, la de OmniGuard).
- Cámaras: columna `mac` (tabla ARP; si no, ONVIF), IP y MAC en Información; se completa sola en las ya cargadas.
- Códec: se corrige con el que informa MediaMTX (ONVIF Media1 no contempla H.265). Si una calidad no se puede mostrar se prueba la otra; el aviso dice qué hacer y la celda reintenta cada 60 s.

## Sin verificar
Los scripts con un Asterisk real y la página del instalador en Windows Server; la Bosch real.
