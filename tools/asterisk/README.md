# OmniGuard - Telefonia (Asterisk)

El modulo de intercomunicadores SIP usa **Asterisk 20** controlado por el servidor OmniGuard mediante **ARI**
(aplicacion `omniguard`). Asterisk solo hace de PBX/puente de audio; la logica (alarmas, operadores, abrir puerta,
grabaciones, megafonia) vive en el servidor.

## Desde el instalador de OmniGuard

En modo *Servidor + Cliente* y con el modulo Telefonia elegido, la pagina **Telefonia** permite instalar Asterisk,
usar el que ya esta en el equipo, conectar con otro Asterisk o dejarlo para despues. Desatendida:
`/TELEFONIA=existente|instalar|despues` y `/TELEFONIA_HOST=<ip>`. Estos scripts quedan en
`<instalacion>\resources\server\tools\asterisk`.

Si Asterisk ya esta, la opcion de instalar lo reinstala. Al usar el existente (o con **Preparar intercomunicadores**)
se agregan a su `modules.conf` los `noload` que falten de bases de datos y registro externo (respaldo en
`modules.conf.omniguard-bak`) y se reinicia Asterisk solo si algo cambio.

## Instalacion a mano en Windows (WSL2)

La distro de WSL es **por usuario**: ejecutar con la cuenta que inicia sesion en el equipo, en PowerShell
**como Administrador**.

    powershell -ExecutionPolicy Bypass -File tools\asterisk\install-asterisk-wsl.ps1 [-PublicHost 192.168.1.10]

El script:

1. Si falta WSL2 ejecuta `wsl --install --no-distribution`. Si hace falta reiniciar sale con codigo 10 y deja una tarea
   unica (`OmniGuard Asterisk (continuar)`) que sigue al iniciar sesion y se elimina al terminar. No reinicia solo.
2. Ajusta `.wslconfig` (`networkingMode=mirrored`, `vmIdleTimeout=-1`, `hostAddressLoopback=true`). Solo si algo
   cambia guarda una copia (`.wslconfig.omniguard-bak`, sin pisar una anterior distinta) y ejecuta `wsl --shutdown`,
   que **detiene todas las distros abiertas**.
3. Importa Ubuntu 24.04 como `OmniGuard-Asterisk` (verifica el SHA256) e instala Asterisk.
4. Escribe la configuracion. Conserva la clave ARI y el certificado si ya existen; si no, los genera.
5. Abre el firewall (UDP 5060, UDP 10000-10199, TCP 8089; perfiles Privado y Dominio).
6. Crea la tarea `OmniGuard Asterisk (WSL)` **al iniciar sesion** de ese usuario, sin ventana. Tras un corte de luz la
   telefonia vuelve cuando ese usuario inicia sesion.
7. Escribe `C:\ProgramData\OmniControl\data\telefonia-instalador.json` y reinicia el servicio OmniGuard si esta en
   marcha; el servidor lo importa (pisa la configuracion guardada) y lo borra.

Otras opciones:

- `-SoloIntegrar`: no reinstala ni toca `.wslconfig`. Toma la clave y el certificado de la distro existente, corrige la
  tarea de inicio y el firewall y entrega la configuracion a OmniGuard.
- `-Uninstall`: quita las tareas, la distro (con su configuracion), el firewall y los archivos de la distro.

Codigos de salida: 0 correcto, 1 error, 10 requiere reiniciar Windows.

Desinstalar OmniGuard quita la tarea de inicio y las reglas de firewall, pero **no** la distro
(`wsl --unregister OmniGuard-Asterisk` para quitarla).

## Instalacion en Linux

`sudo bash tools/asterisk/install-asterisk-linux.sh [IP_PUBLICA]` (Debian/Ubuntu/Raspberry Pi OS; usa systemd), despues de `deploy/instalar-linux.sh`.

- Usa el paquete `asterisk` del sistema. Si no existe (Debian 13 / Raspberry Pi OS actual), compila Asterisk 20.22.0 desde downloads.asterisk.org con la suma SHA-256 verificada.
- `telephony.json` queda en la carpeta de datos del servicio `omnicontrol` y a nombre de su usuario; `OMNICONTROL_DATA_DIR` permite indicar otra. Reinicie OmniGuard para importarlo.
- Los audios quedan en `/var/lib/omnicontrol/sip-sounds`: Asterisk no puede entrar en una carpeta personal.
- Se puede repetir: conserva la clave ARI y el certificado.

## Puertos

| Puerto | Uso |
|---|---|
| 8088/TCP (solo 127.0.0.1) | ARI HTTP/WebSocket; lo usa el servidor OmniGuard |
| 8089/TCP (LAN) | HTTPS/WSS: WebRTC de la app (SIP sobre WebSocket). Tambien expone ARI por TLS dentro de la LAN: la clave ARI es larga y aleatoria y `allowed_origins` queda vacio |
| 5060/UDP | SIP de los intercomunicadores |
| 10000-10199/UDP | Audio RTP |

## Seguridad

- No hay endpoint anonimo: toda llamada exige credenciales. Los endpoints los crea OmniGuard por ARI; no se editan a mano.
- `pjsip.conf` limita el acceso a loopback y a la LAN (`@@LAN_CIDR@@` lo completa el instalador).
- La clave ARI aparece en `/etc/asterisk/ari.conf` y, hasta que el servidor lo importa, en
  `telefonia-instalador.json` (protegido); el servidor la guarda cifrada. Nunca va en la linea de comandos ni en los
  registros.
- Las plantillas de `config/` no contienen claves reales (marcadores `@@ARI_PASS@@`, `@@LAN_CIDR@@`).
- Los navegadores deben aceptar el certificado autofirmado de `https://<IP>:8089` una vez, o usar la huella
  (`certFingerprint`) que OmniGuard entrega a la app.

## Archivos

- `config/` - plantillas (`ari.conf`, `extensions.conf`, `http.conf`, `modules.conf`, `pjsip.conf`, `rtp.conf`,
  `sorcery.conf`, `omniguard-asterisk.sh`).
- `install-asterisk-wsl.ps1`, `install-asterisk-linux.sh` - instaladores (a mano o desde el instalador de OmniGuard).
- `omniguard-telefonia.ps1` - funciones compartidas con `omnicontrol-servidor.ps1`.
