# Plan 1.26.0 — Licencias por equipo y por módulos

Fecha: 2026-12-24. Estado: **aprobado el 2026-12-24; implementado y probado (506 pruebas). Clave pública 628330d2b067aecf incluida; instaladores Azul y Rojo armados y verificados. Azul instalada en la PC principal el 2026-12-24 (datos conservados); `.req` del servicio instalado comprobado, con todos los datos; primera licencia real activa (confirmado por el usuario)**. Las reglas de acceso (horarios y feriados) pasan a 1.27.0 y lo siguiente se corre un número.

## Recorrido

1. **Cliente:** Configuración > Licencia > **Generar solicitud (.req)**. Se descarga `OmniGuard-<equipo>-<fecha>.req` y lo envía.
2. **Vos:** abrís el `.req` en **OmniGuard Licencias** (aplicación aparte), marcás los módulos, elegís vigencia y generás el `.lic`.
3. **Cliente:** Licencia > **Cargar licencia (.lic)**. Se aplica al momento, sin reiniciar y sin Internet.

## Hoy

- Existe la demo de 90 días (todos los módulos) y la carga del `.lic`, pero el archivo no se valida: `validateLicenseFile` siempre responde «formato pendiente».
- Los módulos se activan en `services/modules.js`; la licencia no influye.

## 1. Solicitud (.req)

Los datos son los del **servidor**, aunque el botón se use desde otra PC. Texto JSON legible, con suma de control para detectar archivos dañados. Sin contraseñas, cámaras ni usuarios.

| Dato | Uso |
|---|---|
| UUID y serie de la placa, serie del BIOS | Identificar el equipo |
| Serie del disco de sistema, CPU, identificador de Windows, MAC físicas | Confirmar el equipo |
| Nombre, fabricante, modelo, sistema operativo | Que reconozcas de quién es |
| Versión de OmniGuard y lista de módulos disponibles | Que la mini aplicación muestre los módulos de esa versión |
| Cliente y nota (opcionales, los escribe quien genera) | Referencia |

- Se descartan valores de relleno («To be filled by O.E.M.», ceros, etc.).
- Linux: `machine-id`, MAC, serie de la Raspberry Pi y UUID de la placa si se puede leer.
- API: `POST /api/license/request` (solo Administrador, queda en auditoría).

## 2. Licencia (.lic)

Contiene número, cliente, identificación del equipo, módulos, fecha de emisión y vencimiento (o «sin vencimiento»), firmado con ECDSA P-256.

- La mini aplicación firma con una **clave privada** que solo tenés vos. OmniGuard lleva la **clave pública**: puede comprobar licencias, no crearlas.
- Cambiar un módulo, una fecha o el equipo invalida la firma.
- El servidor admite más de una clave pública, por si alguna vez hay que cambiarla.
- Se quita el campo «Código de licencia»: el archivo firmado ya lo reemplaza.

### ¿Es el mismo equipo?

Debe coincidir la **placa** (UUID o serie) y además **uno** de estos: disco, identificador de Windows o MAC.

| Cambio | Resultado |
|---|---|
| Disco nuevo, Windows reinstalado o placa de red nueva | Sigue valiendo |
| Placa madre nueva, u otra PC | Pide licencia nueva |
| Máquina virtual clonada con UUID nuevo | Pide licencia nueva |
| Copia exacta de una máquina virtual, mismo UUID | **No se detecta** sin conexión |

Si el equipo no informa ningún dato de placa, se exigen disco e identificador de Windows.

## 3. Efecto en OmniGuard

- **Módulo activo = elegido por el administrador y además licenciado.** Se controla en `isModuleEnabled`, así que alcanza a menú, permisos, API y motores.
- Video en vivo, grabación, mapas, dispositivos CCTV y administración vienen siempre incluidos.
- En Módulos, los no licenciados aparecen bloqueados: «No incluido en la licencia». La elección y los datos se conservan; al licenciarlos vuelven como estaban.
- Antes de cargar una licencia que quita módulos en uso, la pantalla avisa cuáles se desactivan y pide confirmar.

| Situación | Comportamiento |
|---|---|
| Sin licencia | Demo de 90 días con todo, como hoy |
| Licencia válida | Rigen sus módulos y su fecha |
| Por vencer (15 días) | Franja de aviso |
| Vencida | Solo lectura; se sigue operando (puertas, alarmas, video), como hoy |
| Archivo de otro equipo, alterado o vencido al cargarlo | Se rechaza con el motivo; se conserva la licencia anterior |
| El equipo cambió con la licencia ya cargada | 15 días de gracia con aviso; después, solo lectura |

- Quitar la licencia vuelve a la demo con sus fechas originales.
- Atrasar el reloj no alarga la vigencia: se recuerda la última fecha vista.
- `OMNI_LICENSE_NOW` (fecha forzada para pruebas) deja de funcionar en el producto instalado.
- Instalaciones existentes: siguen en su demo, sin cambios, hasta cargar un `.lic`.

## 4. OmniGuard Licencias (mini aplicación)

`tools/licencias/`: un solo `.exe` de Windows, pequeño y sin instalador, con el estilo de OmniGuard (WPF, .NET Framework incluido en Windows).

- **Primer uso:** elegís una contraseña y se crea tu clave. Se guarda cifrada (AES-256 y HMAC, PBKDF2-SHA256) y te pide hacer una copia.
- **Nueva licencia:** abrir o arrastrar el `.req`; muestra equipo y cliente; casillas de módulos (marca solas las dependencias: Automatizaciones requiere Alarmas; Acreditaciones requiere Control de acceso); vencimiento por fecha, 1 año o sin vencimiento; **Generar .lic**.
- **Emitidas:** historial con número, cliente, equipo, módulos y vencimiento; permite volver a emitir con otros módulos.
- **Clave:** copia de seguridad, restaurar y exportar la clave pública (`.pub`).

**La mini aplicación y la clave privada nunca van dentro de los instaladores de OmniGuard**; el armado se detiene si las encuentra.

## 5. Orden de trabajo

1. Mini aplicación y servidor, con una clave de prueba que solo vale en las pruebas.
2. **Tu parte:** abrís la mini aplicación, creás tu clave y me pasás el archivo `.pub` (no es secreto). Nunca me pases la contraseña ni la clave privada.
3. Incluyo tu clave pública, armo la 1.26.0 (Azul y Rojo) y probamos el recorrido completo. El armado no sigue sin esa clave.

## Límites

- Protege contra copiar la licencia a otro equipo o modificar el archivo. No impide que alguien con permisos de administrador y conocimientos altere el programa instalado.
- Desinstalar borrando los datos reinicia la demo de 90 días, como hoy.
- Si perdés la clave privada o su contraseña, no se pueden emitir más licencias para las versiones ya entregadas. Por eso la copia es obligatoria en el primer uso.
- Una licencia emitida no se puede anular a distancia; para eso conviene ponerle vencimiento.

## Pruebas

- `.lic` válido, alterado, de otro equipo, vencido, firmado con otra clave y dañado.
- Tabla de cambios de equipo, valores de relleno, período de gracia y reloj atrasado.
- Cada módulo no licenciado: menú, permisos, API (403) y motores; al licenciarlo vuelve con sus datos.
- Restaurar un respaldo en otro equipo.
- Interoperabilidad: el `.exe` genera el `.lic` y el servidor lo valida. Verificado en pequeño el 2026-12-24 (firma válida y alteración detectada).
- Lectura de los datos físicos con la cuenta del servicio (LocalService), que tiene menos permisos: **verificado el 2026-12-24 en la PC principal** (los siete datos presentes e iguales a los leídos con la cuenta del usuario).
- Suite completa, instaladores Azul y Rojo.
