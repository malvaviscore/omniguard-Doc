# Decisiones, pendientes e historia

Contenido: decisiones del usuario · riesgos aceptados · pausado · pendiente · próximas versiones · cómo nació

## Decisiones del usuario (vigentes)

| Tema | Decisión | Motivo |
|---|---|---|
| Nombre | OmniControl pasó a OmniGuard en la 1.7.0; lo interno no cambia | Dominio .cl ocupado; no romper instalaciones |
| Web y escritorio | Deben hacer lo mismo; solo queda en el escritorio lo ligado al equipo (lector USB) | No depender de un PC concreto. Reemplaza la idea inicial de "web solo para configurar" |
| Servidor como NVR | Graba por defecto; un NVR dedicado toma las cámaras solo | No asignar cámara por cámara |
| Retención | Calculada según disco, calidad y compresión | No fijar días a mano |
| H.265 | La aplicación lo resuelve; no se pide cambiar la cámara | Cámaras existentes de los clientes |
| Stream incompatible | Buscar solo otro compatible | Que se vea sin configurar |
| Primera contraseña ARI y SIP | El usuario puede escribirlas desde el programa | Las generadas fallaron en otra instalación |
| Puertos | 80 y 443; 3000 sigue abierto | Compatibilidad |
| Licencia | Obligatoria, sin demostración, por equipo y por módulos | Venta por módulos |
| Correo | Fuera del producto por ahora. La página web sí avisa por correo cada solicitud, con n8n y Gmail | Dijo que el producto no lo necesita; el aviso de solicitudes lo pidió él |
| Firma de licencias | En la mini aplicación de este PC; el buzón guía, comprueba y envía | Eligió no llevar la clave privada a la Raspberry, que publica la página web |
| Bandeja desde fuera | Con Tailscale: el puerto 8081 y Tailscale SSH (lo pidió el 2026-12-29); no se publica en internet | Quiere atender solicitudes fuera de su red; tiene datos de clientes |
| Página web | Azul, en omniguard.cl con un túnel de Cloudflare; la demo se pide «al canal de ventas» | Pedido suyo |
| Sitio principal | La Raspberry es el servidor y este PC, solo cliente | A propósito |

## Riesgos aceptados: no "corregir"

- El primer ingreso de `admin` es con la contraseña en blanco y desde cualquier equipo, y obliga a cambiarla. Se había reemplazado por
  un código de un solo uso y el usuario pidió volver.
- El segundo factor es opcional y no se ofrece en la interfaz.

## Pausado o descartado

- **BioStar X (Suprema):** plan aprobado y luego en pausa. Partir de `docs/planes/plan-conectores-biostar-x.md` y `_pendiente/biostarx`.
- **Cámara Jortan de prueba (192.168.1.2):** descartada; ella misma rechaza todas las contraseñas por RTSP. El soporte Yoosee sigue.

## Pendiente

- **Seguridad** (`docs/seguridad/auditoria-2026-12-25.md`, úsense sus códigos): A1 consola sin cifrar, M4 NVR por HTTP, M13 SIP sin
  cifrar y MQTT con TLS van en una versión propia, porque obligan a reconfigurar equipos. M11, firma de instaladores, requiere
  comprar un certificado. A3, sacar el `.ogkey` de OneDrive, es del usuario.
- **Sin probar con equipos reales:** grabación con cámara y NVR dedicado reales, intercomunicador físico, impresora de credenciales,
  tarjetas DESFire con claves DES no nulas, cámara Bosch del segundo sitio.
- **Datos de prueba** «PRUEBA · » en la Raspberry: quitarlos antes del uso real (`tools/datos-prueba/`).
- **Documentos:** el manual de instalación sigue en la 1.19.1 y el control de cambios, en la 1.21.0.
- **Escala:** 2000 cámaras y 1000 puertas exigen nodos NVR y otra base de datos. Medido: 100 cámaras de 4 Mbps ocupan 50 MB/s de
  disco; 200 saturaron un NVMe de portátil.

## Próximas versiones (`docs/planes/plan-mejora-genetec.md`)

Se empiezan solo cuando el usuario lo pide.

| Versión | Contenido |
|---|---|
| 1.27.0 | Horarios y feriados de acceso, apertura programada, zona horaria única, simulador |
| 1.28.0 | Niveles de amenaza, alarma confirmada, webhooks (el correo de ese plan choca con lo que dijo el usuario: preguntar) |
| 1.29.0 | Evidencia protegida, marcadores, exportación firmada, reproducción sincronizada |
| 1.30.0 | Visitantes, antipassback, dos personas |
| 1.31.0 | Eventos ONVIF y permisos por cámara |

Genetec es inspiración funcional: no se copian textos, pantallas ni marca. Un bloqueo de acceso nunca debe impedir **salir**.

## Cómo nació

| Etapa | Versiones | Qué se sumó |
|---|---|---|
| Consola web | antes del 08-12-2026 | Dispositivos MQTT, cámaras ONVIF, alarmas, incidencias, automatizaciones |
| Escritorio | 1.0 a 1.4 | Video en vivo, control de acceso, mapas, instalador con servicios de Windows |
| Acreditaciones | 1.5 y 1.6 | Tarjetas DESFire, decisión de acceso en línea, informes |
| OmniGuard | 1.7 a 1.13 | Marca nueva, protocolos en diagrama, PTZ, credenciales impresas, Rojo y Azul |
| Operación | 1.14 a 1.18 | Procedimientos guiados, estados, colaboración, exportación de incidentes |
| Telefonía y consola única | 1.19 y 1.20 | Asterisk e intercomunicadores; web y escritorio iguales |
| Grabación | 1.21 a 1.24 | Nodos NVR, reproducción, respaldo, HTTPS, salud de cámaras, servidor como NVR |
| Instalación y compatibilidad | 1.25 | Módulos y telefonía en el instalador, H.265, stream alternativo |
| Licencias y publicación | 1.26 | `.req` y `.lic`, página web, Raspberry como servidor, auditoría y correcciones de seguridad, manual de usuario |

Detalle por versión: `docs/control-de-cambios/_generador/contenido.py` (hasta 1.21.0) y `docs/planes/` (desde 1.22).
