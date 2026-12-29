# Plan 1.25.0 — Módulos a elección y telefonía desde el instalador

Fecha: 2026-12-23. Estado: **instalada (Azul) el 2026-12-23; falta conectar la telefonía real: en la instalación quedó «Configurar después»**. Va después de la 1.24.0.

## Objetivo

En modo *Servidor + Cliente*, el instalador pregunta qué módulos se quieren usar y, si se elige Telefonía, la deja
configurada. Video en vivo, mapas, grabación y alta de dispositivos CCTV existen siempre.

## 1. Página «Módulos» del instalador

| Siempre incluidos (marcados, sin poder quitarlos) | A elección |
|---|---|
| Video en vivo | Alarmas y protocolos |
| Grabación | Automatizaciones (requiere Alarmas) |
| Mapas | Control de acceso y lector de tarjetas |
| Dispositivos CCTV (cámaras y NVR) | Acreditaciones (requiere Control de acceso) |
| Usuarios, Auditoría, Respaldo, Seguridad, Licencia, Monitoreo | Informes |
| | Telefonía e intercomunicadores |

- Instalación nueva: todos los opcionales marcados, salvo Telefonía.
- Actualización: se conserva la elección anterior. Si no hay ninguna guardada, quedan todos activos: nadie pierde
  una función al actualizar.
- Solo Cliente: la página no aparece; los módulos los define el servidor.
- Desatendida: `/MODULES=alarms,access,...`.

Los programas se copian siempre completos; elegir módulos los **activa o desactiva**. Así se puede cambiar de idea
después desde una página nueva **Módulos** (solo Administrador), sin reinstalar. Desactivar un módulo no borra sus datos.

### Servidor e interfaz
- `meta.modules` guarda la elección. El instalador la deja en `data\modulos.json` y el servidor la importa.
- Módulo desactivado: no aparece en el inicio, el menú ni los roles, y su API responde `403 MODULE_DISABLED`.
- Con Alarmas desactivado, la vigilancia de cámaras sigue mostrando el estado de cada cámara, sin crear incidentes.
- Los módulos fijos se validan en el servidor: no se pueden desactivar por API.

## 2. Página «Telefonía» (solo si se eligió el módulo)

1. **Instalar Asterisk en este equipo.** Usa `tools/asterisk/install-asterisk-wsl.ps1`, que pasa a ir dentro del
   instalador. Genera la clave ARI y la entrega a OmniGuard: el usuario no escribe ninguna contraseña.
2. **Usar el Asterisk de OmniGuard que ya está en este equipo.** Aparece si existe la distro `OmniGuard-Asterisk`. Toma la
   clave de su configuración. Resuelve el error 401 que aparece al reinstalar con la base borrada.
3. **Conectar con otro Asterisk.** Dirección, usuario y contraseña, con botón para probar la conexión.
4. **Configurar después**, desde la página Telefonía.

En todos los casos se pide la IP del servidor para los equipos (detectada, editable).

### Condiciones
- La opción 1 necesita Internet (descarga Ubuntu 24.04 con SHA-256 verificado, y Asterisk) y WSL2. Si falta WSL2 hay que
  activarlo y **reiniciar Windows**: el instalador lo avisa y la configuración sigue tras el reinicio.
- Modifica `.wslconfig` (con copia) y reinicia WSL: **detiene las otras distros abiertas**. Se avisa antes y se pide confirmación.
- Si la telefonía falla, el resto de OmniGuard queda instalado y se puede reintentar desde la página Telefonía.
- La clave nunca va en la línea de comandos ni en los registros: se pasa en un archivo con permisos de administrador que
  se borra al importarlo.

### Errores existentes que se corrigen
- La ruta por defecto «vista desde Asterisk» (`.../OmniControl/sip-sounds`) no coincide con la del servidor
  (`...\OmniControl\data\sip-sounds`). Además, `data` está protegida y Asterisk no puede leerla. Ambas pasan a
  `C:\ProgramData\OmniControl\sip-sounds`; se migra solo si la ruta es la de fábrica.
- La pantalla muestra «401 Authentication required»; pasará a decir que la contraseña ARI guardada no es la de Asterisk.

### Verificado antes de programar (2026-12-23)
- La distro de WSL se registra por usuario (HKCU) y no existe para SYSTEM: la tarea «al iniciar Windows» como SYSTEM que
  registra `install-asterisk-wsl.ps1` no sirve. Pasa a ejecutarse **como el usuario dueño de la distro, al iniciar su
  sesión**. Límite: tras un corte de luz, la telefonía vuelve cuando ese usuario inicia sesión; se avisa en el instalador.
- `Quitar-Firewall` de `omnicontrol-servidor.ps1` borra por prefijo «OmniGuard …», así que también borra las reglas
  «OmniGuard Asterisk …» en cada actualización. Al instalar deben conservarse; al desinstalar se quitan.
- Si la cuenta que aceptó el UAC no es la de la sesión abierta, la distro quedaría en otra cuenta: las opciones 1 y 2 se
  rechazan con un mensaje claro.

## 2 bis. Contrato entre el instalador y el servidor
Todo en `C:\ProgramData\OmniControl\data` (protegida). UTF-8 sin BOM; el servidor tolera BOM.

| Elemento | Quién escribe | Formato y uso |
|---|---|---|
| `modulos.json` | Instalador | `{"modules":["alarms",...]}` con los opcionales activos. El servidor lo importa al arrancar y lo borra |
| `modulos-activos.txt` | Servidor, al arrancar y en cada cambio | Una línea: opcionales activos separados por coma. El instalador lo usa para premarcar |
| `telefonia-instalador.json` | Instalador | Mismos campos que `telephony.json`. Se importa **siempre** (pisa lo guardado) y se borra. Si está mal formado, se borra y se registra sin mostrar su contenido |
| `OMNICONTROL_SIP_SOUNDS` | Definición del servicio | `C:\ProgramData\OmniControl\sip-sounds`. Carpeta local de audios por defecto |

Claves de opcionales: `alarms`, `automations`, `access`, `credentials`, `reports`, `telephony`. Dependencias:
`automations`→`alarms`, `credentials`→`access`. `alarms` abarca incidencias, protocolos y operadores; `access` abarca el
lector de tarjetas. Sin `meta.modules`: todos activos.

## 3. Archivos principales
- `desktop/build/installer.nsh`: dos páginas nuevas y parámetros desatendidos.
- `packaging/recursos/omnicontrol-servidor.ps1`: acciones para guardar módulos y configurar telefonía.
- `packaging/` (staging): incluir `tools/asterisk`.
- `tools/asterisk/install-asterisk-wsl.ps1`: reutilizar la instalación existente y conservar la clave ARI.
- Servidor: servicio y ruta de módulos, `perms.js`, `telephony/settings.js`.
- `shared/`: inicio, menú, roles y página Módulos.

## 4. Pruebas
- Módulos: fijos no desactivables, dependencias, 403, datos conservados, actualización sin elección previa.
- Instalador: compilación con makensis y recorrido de cada opción en una máquina virtual o Windows Sandbox, no en el equipo en uso.
- Telefonía: importación de la clave, rutas de audio y mensajes de error.

## Versiones
La 1.24.0 (el servidor como NVR) se publica primero. Las reglas de acceso (horarios y feriados) pasan a la 1.26.0.
