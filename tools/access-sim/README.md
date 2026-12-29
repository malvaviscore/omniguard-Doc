# Simulador de dispositivos de control de acceso

Simulador con interfaz web local que se comporta como lectores, controladoras o módulos de E/S de OmniGuard: se conecta al broker MQTT, publica `info`, `health` y `events`, y recibe `commands`. Sirve para probar el módulo Control de acceso sin hardware.

## Uso

1. Doble clic en `iniciar-simulador-acceso.cmd` (instala dependencias con `npm install` si faltan, inicia y abre http://localhost:8098).
   - A mano: `npm install` y después `npm start`.
2. Requiere Node 22 o superior.
3. Detener / reiniciar:
   - Botones **Reiniciar** y **Detener** arriba a la derecha de la página.
   - O doble clic en `reiniciar-simulador-acceso.cmd` / `detener-simulador-acceso.cmd`.
   - Reiniciar vuelve a cargar el código (útil después de actualizar) y reconecta los dispositivos con conexión automática. Solo funciona si el simulador se inició con `iniciar-simulador-acceso.cmd` (la ventana lo relanza al salir con código 75); iniciado con `npm start`, "Reiniciar" lo detiene.
   - API: `POST /api/system/restart` y `POST /api/system/stop`.

Variables de entorno: `ACCESS_SIM_PORT` (puerto de la UI, por defecto 8098) y `ACCESS_SIM_DATA` (carpeta de datos, por defecto `data\`). La UI escucha solo en 127.0.0.1.

## Cómo crear el dispositivo en OmniGuard

1. En OmniGuard entrá a Dispositivos / Control de acceso y creá un dispositivo nuevo.
2. Copiá el **ID** del dispositivo y el **usuario** y la **contraseña MQTT** (la contraseña se muestra una sola vez).

## Cómo cargarlo en el simulador

1. Botón **Nuevo dispositivo**.
2. Host y puerto del broker de OmniGuard (p. ej. `localhost` o `192.168.1.11`, puerto `1883`).
3. ID de dispositivo, usuario y contraseña MQTT copiados de OmniGuard.
4. Tipo (lector, controladora, E/S), cantidad de entradas y salidas, intervalo de health y las tablas de **Entradas** y **Salidas** (ver "Configuración de entradas y salidas").
5. Guardá y apretá **Conectar**. La configuración queda en `data\config.json` (incluye la contraseña en texto plano, solo local; la API y la UI nunca la devuelven, solo `hasPassword`).

## Configuración de entradas y salidas

Cada entrada y cada salida tiene su propia configuración, y se asocian entre sí como en una controladora real. Se edita en el formulario del dispositivo (cambiar la cantidad agrega o quita filas) y se persiste en `data\config.json` dentro de `io`.

**Entradas** (E1..EN): `name` (hasta 40 caracteres), `type` (`door` sensor de puerta, `rex` botón de salida, `tamper`, `alarm` pánico/sensor, `generic`), `contact` (`NO` normal abierto o `NC` normal cerrado), `output` (número de la salida asociada o `null`) y, solo para `door`, `heldOpenSec` (5 a 3600 s, por defecto 30).

**Salidas** (S1..SM): `name`, `type` (`lock` cerradura/relé de puerta, `siren`, `light`, `generic`), `pulseSec` (entero de 1 a 600 s, por defecto 3) e `idle` (`off` u `on`, estado de reposo).

Valores por defecto:

| Tipo | Entradas | Salidas |
|---|---|---|
| Controladora (4E/2S) | E1 Sensor de puerta (door, NC, S1), E2 Botón de salida (rex, NO, S1), E3 Tamper (tamper, NC, S2), E4 Entrada 4 (generic, NO, sin salida) | S1 Cerradura (lock, 3 s, off), S2 Sirena (siren, 10 s, off) |
| Lector (2E/1S) | E1 Sensor de puerta (door, NC, S1), E2 Botón de salida (rex, NO, S1) | S1 Cerradura (lock, 3 s, off) |
| E/S | todas `generic` | todas `generic` |

Se valida que la salida asociada exista (error). Un sensor de puerta sin salida asociada, o asociado a una salida que no es `lock`, se guarda con una **advertencia** (se muestra en la tarjeta).

**Migración**: un `config.json` viejo (sin `io`, con `inputNames` y `pulseSeconds`) se convierte al iniciar: se generan las E/S según el tipo del dispositivo, se conservan los nombres de entradas y el antiguo pulso global pasa a `pulseSec` de todas las salidas salvo las sirenas. El archivo se reescribe ya migrado.

## Semántica de active/inactive y NC

`{"input":n,"state":"active"}` significa que la entrada está **activada lógicamente**, no el nivel eléctrico. Para una entrada `NC` (normal cerrado), "active" es contacto abierto (p. ej. puerta abierta o tamper activado); para `NO`, contacto cerrado. En la UI, el interruptor de cada entrada es el estado lógico.

## Lógica local según asociaciones

El dispositivo decide por sí mismo, sin servidor:

- **Botón de salida (`rex`)** activado: pulso de su salida asociada (`pulseSec` de esa salida). El evento lleva `"reason":"rex"`.
- **Sensor de puerta (`door`)**: si se activa (puerta abierta) mientras su salida asociada **no** está activa, es **puerta forzada**: el estado pasa a `alarm` hasta que la puerta se cierre más 10 s; el evento lleva `"reason":"forced"`. Si queda activa más de `heldOpenSec`, es **puerta abierta demasiado tiempo**: alarma hasta que se cierre, y se publica un evento adicional `{"input":n,"state":"active","reason":"held_open"}`. Sin salida asociada no se detecta puerta forzada.
- **`tamper` y `alarm`** activados: estado `alarm` mientras estén activos (evento con `reason` `tamper` o `alarm`); si tienen asociada una salida `siren` o `light`, se enciende mientras dure.
- **Simular puerta física** (opción del dispositivo): al activarse una salida `lock`, los sensores de puerta asociados se activan 1 s después y se desactivan al volver la salida a reposo.
- **Escenarios** ("Puerta forzada", "Puerta abierta demasiado tiempo"): usan la primera entrada `door` (o la elegida en un selector si hay varias) y solo manipulan la entrada; la detección la hace la lógica anterior. "Abierta demasiado tiempo" primero pulsa la cerradura asociada (apertura autorizada) y deja la puerta abierta `heldOpenSec` + 5 s.
- **Forzar alarma**: interruptor manual. El estado publicado es la alarma manual OR la alarma por lógica local.

"Activa" para una salida es que su nivel difiere del reposo (`idle`). El comando `on` pone la salida encendida y `off` apagada (nivel literal); `pulse` pasa al nivel contrario al reposo durante `pulseSec` y vuelve a reposo.

## Funciones por dispositivo

- Conectar / Desconectar y estado de conexión (conectando, conectado, error con mensaje, p. ej. credenciales incorrectas).
- Estado publicado En línea / Alarma, con los motivos activos (Puerta forzada, Abierta demasiado tiempo, Tamper, Alarma) y el interruptor **Forzar alarma**.
- Entradas: tipo, `NO`/`NC`, "→ S1 Cerradura", interruptor (publica el evento al cambiar) y botón **Pulsar** (activa y vuelve a inactiva al 1 s).
- Salidas: LED por salida con tipo, pulso, reposo y "← E1, E2", que responde a `on`, `off` y `pulse`, más registro de comandos recibidos.
- Registro de actividad (últimos 50 mensajes enviados y recibidos).
- Escenarios (requieren estar conectado), ver arriba.
- Duplicar (la copia queda sin autoconectar y con el mismo ID: editala) y Eliminar (con confirmación).
- Al guardar la configuración estando conectado se vuelve a publicar `info`.

## Protocolo (MQTT)

Cada dispositivo usa su usuario y contraseña, y solo puede publicar en `omnicontrol/devices/{id}/health|info|events` y suscribirse a `omnicontrol/devices/{id}/commands`.

| Tópico | Sentido | Payload |
|---|---|---|
| `.../info` | simulador a OmniGuard, al conectar y al guardar la configuración | ver abajo |
| `.../health` | simulador a OmniGuard, cada N s y al cambiar la alarma | `{"status":"online"\|"alarm","uptime":s,"temp":n,"rssi":n}` |
| `.../events` | simulador a OmniGuard | `{"input":n,"state":"active"\|"inactive"}` (n >= 1), con `"reason":"forced"\|"held_open"\|"rex"\|"tamper"\|"alarm"` opcional |
| `.../events` (salida) | simulador a OmniGuard | `{"output":n,"state":"active"\|"inactive"}` (sin `input`). Se publica cada vez que cambia el estado activo de una salida, sea cual sea el origen (comando, botón de salida, sirena por alarma, fin de pulso), y al conectar (después de `info`) para todas las salidas |
| `.../commands` | OmniGuard al simulador | `{"output":n,"action":"on"\|"off"\|"pulse"}` |

Formato de `info` (`inputs` y `outputs` numéricos se mantienen por compatibilidad):

```json
{"kind":"controller","model":"SIM-CONTROLLER-1","firmware":"0.1.0-sim","inputs":4,"outputs":2,
 "io":{"inputs":[{"n":1,"name":"Sensor de puerta","type":"door","contact":"NC","output":1,"heldOpenSec":30}],
       "outputs":[{"n":1,"name":"Cerradura","type":"lock","pulseSec":3,"idle":"off"}]}}
```

(`heldOpenSec` solo aparece en entradas `door`; `output` es `null` si no hay salida asociada.) `pulse` usa el `pulseSec` de esa salida y al terminar vuelve al estado de reposo. Si OmniGuard deja de recibir `health`, marca el dispositivo como fuera de línea.
## Lectura de tarjetas

Cada dispositivo simulado tiene el botón **Presentar tarjeta** (habilitado con el dispositivo conectado y una tarjeta virtual colocada sobre su lector, ver «Tarjetas virtuales DESFire»). Publica en `omnicontrol/devices/{id}/events`:

```json
{"card":{"uid":"04AABBCCDDEE80"},"reader":1}
```

El `uid` es el que entrega `activate()` de la tarjeta (con UID aleatorio, el `08xxxxxx` de esa presentación). La tarjeta **permanece sobre el lector**: OmniGuard abre entonces una sesión `nfc/cmd` (`detect`, `apdu`..., `end`) por el mismo dispositivo, lee la credencial con la clave de lectura y decide el acceso en línea. Si lo autoriza, envía `{"output":n,"action":"pulse"}` a `commands` (la cerradura se activa en el simulador). API local equivalente: `POST /api/devices/:id/present` (400 si el dispositivo no está conectado o no hay tarjeta sobre el lector).

## Tarjetas virtuales DESFire

Para probar el módulo **Acreditaciones** de OmniGuard sin hardware, el simulador incluye tarjetas **MIFARE DESFire virtuales** y hace de codificador NFC por MQTT.

- En la UI (sección "Tarjetas virtuales") se crea una tarjeta con nombre, se **coloca** en un dispositivo simulado conectado (o se retira), se **restablece** a fábrica (clave PICC DES de ceros, sin aplicaciones) y se elimina. Cada tarjeta muestra su UID, las aplicaciones y los archivos (nunca las claves). Las tarjetas se guardan en `<carpeta de datos>/cards/<id>.json` y se vuelven a colocar al reiniciar.
- El dispositivo atiende `omnicontrol/devices/{id}/nfc/cmd` (`detect`, `apdu`, `end`) y responde en `.../nfc/resp` (protocolo en el README de OmniGuard). Si `detect` llega sin tarjeta colocada, espera hasta que se coloque (o venza el tiempo).
- La tarjeta implementa DESFire EV1/EV2 nativo sobre APDU `90 xx`: autenticación DES/2K3DES/3K3DES/AES, mensajería segura (MAC/cifrada), aplicaciones, archivos estándar/backup, cambio de claves/ajustes, `GetCardUID` y UID aleatorio. Su criptografía es una copia independiente del motor del servidor, pero **escrita por la misma mano**: sirve para probar el flujo, no prueba conformidad con tarjetas reales.
- API local (solo 127.0.0.1): `GET /api/cards`, `POST /api/cards` `{name}`, `DELETE /api/cards/:id`, `POST /api/cards/:id/place` `{deviceId}`, `POST /api/cards/:id/remove`, `POST /api/cards/:id/reset`. Evento SSE `cards`.
- Probado en `server/test/api-credentials.test.js` (grabar, revocar con borrado de tarjeta, ocupación del codificador y aislamiento ACL MQTT) y `server/test/api-access-card.test.js` (decisión de acceso y **Lector de tarjetas** de OmniGuard, que lee el archivo de datos v2 de estas tarjetas virtuales por MQTT). No requiere cambios del simulador: las tarjetas virtuales sirven tal cual para leer (RUN, empresa, zonas y caducidad se graban como números dentro del archivo cifrado).

## Prueba automática

`npm test` (o `node scripts\probar-simulador.mjs [carpeta]`) levanta un servidor OmniGuard temporal en puertos alternativos (HTTP 3102, MQTT 21884, MQTT WS 28884) con una base de datos temporal (ingresa la primera vez con la contraseña en blanco), un simulador en el 18099, y verifica: migración de una config vieja, validación de E/S, info con `io` (en `info_payload` o `ioConfig` del servidor), eventos de entrada, comandos on/off/pulse con `pulseSec` propio, rex con pulso local, puerta forzada, puerta abierta demasiado tiempo, tamper con sirena, alarma manual, puerta física, escenarios, credenciales incorrectas, desconexión a offline, duplicar/eliminar y persistencia. No usa los puertos reales 3000 ni 1883.

## Seguridad

- La UI y la API escuchan solo en 127.0.0.1 y rechazan solicitudes con `Host` u `Origin` no locales.
- Se validan tipos y rangos de todo lo que entra por la API; no se ejecuta ningún programa externo.
- La contraseña MQTT nunca se devuelve ni se registra.
