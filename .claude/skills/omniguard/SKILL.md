---
name: omniguard
description: >-
  Cargar ANTES de responder, planificar o tocar nada de OmniGuard (antes OmniControl, carpeta omnicontrol), también si solo
  se pide explicar pasos o qué archivos cambiar: tiene los archivos exactos de cada tarea, el procedimiento de publicación, las
  decisiones vigentes del usuario y las reglas de seguridad, que la memoria sola no trae completas o trae desactualizadas.
  Cubre cámaras, video, grabación, NVR, control de acceso, tarjetas DESFire, acreditaciones, alarmas, incidencias, protocolos,
  automatizaciones, mapas, informes, telefonía, intercomunicadores, Asterisk, módulos opcionales, licencias .req y .lic, la
  Raspberry, el Windows Server, la página web y su buzón, instaladores Rojo y Azul, seguridad, manuales y marca. También ante
  "implementalo", "instalala", "actualizala", "prepará la siguiente versión" o una captura de la aplicación con un error.
---

# OmniGuard

Plataforma de seguridad electrónica que reúne video, control de acceso, alarmas con protocolos, automatizaciones,
acreditaciones, informes y telefonía. Un solo desarrollador, sin repositorio git, con instalaciones reales en uso: un error
de publicación se nota el mismo día, por eso el flujo insiste en ensayar, respaldar y comprobar.

El código está en `omnicontrol/`. El producto se llama **OmniGuard**; `omnicontrol` sobrevive solo en identificadores internos.

## Antes de actuar

1. **Mire el estado real**, porque las versiones y equipos de los documentos envejecen:
   `python .claude/skills/omniguard/scripts/estado.py` (solo lee: versiones del código, instaladores, este PC y sitio web;
   con `--raspberry` consulta también la Raspberry por SSH).
2. **Lea solo la referencia que necesite:**

| Si el pedido trata de… | Lea |
|---|---|
| Dónde está algo, API, base de datos, puertos, MQTT, video, pruebas | `references/arquitectura.md` |
| Qué hace el producto, reglas de negocio, módulos, roles, tarjetas, licencias | `references/funcionalidades.md` |
| Subir versión, compilar, instalar, Raspberry, Windows Server, página web | `references/publicar.md` |
| Por qué algo es así, qué está pendiente o pausado, próxima versión | `references/decisiones.md` |
| Textos de pantalla, colores, logos, manuales Word y PDF | `references/marca-y-documentos.md` |

3. Si el dato que va a usar puede haber cambiado (un puerto, una ruta, si algo está instalado), confírmelo en el código o en
   el equipo. Ante una contradicción mandan, en orden: el código, los planes de `omnicontrol/docs/planes/`, esta skill y el
   `README.md`, que tiene partes antiguas.

## Cómo se trabaja con este usuario

- Escribe en español y suele seguir la conversación desde otro equipo: respuestas breves, en **español con "usted"**.
- **Cambios grandes:** primero un plan (`omnicontrol/docs/planes/plan-<versión>.md`) con decisiones, archivos, pruebas y
  riesgos. Se espera su aprobación. Cuando dice **"implementalo"** se delega en el agente `implementer`; para leer muchos
  archivos se usa `Explore`. Así lo pide `CLAUDE.md`, que manda sobre esta skill.
- **Correcciones chicas y pedidos directos** se hacen de una vez.
- **Compilar, instalar, actualizar un equipo o publicar** se pregunta por separado, salvo que el pedido ya lo diga ("dejala en
  producción"). Un sí para la Raspberry no vale para este PC ni para el Windows Server.
- Una captura sin texto es un reporte de error: identifique la pantalla y busque su texto en `shared/`.
- Si algo no se probó con equipos reales (cámara, intercomunicador, lector, NVR), dígalo así. No lo dé por comprobado.

## Reglas que protegen al usuario

- **Contraseñas, tokens y claves los escribe él**, en la terminal o en la pantalla. No se piden por chat, no se pasan como
  argumento de un comando ni se muestran; las direcciones RTSP se enmascaran (`rtsp://***@`).
- **Clave de licencias:** no abrir, mover ni crear el `.ogkey`, ni pedir su contraseña. La mini aplicación, el `.ogkey` y el
  `.pub` no van dentro de ningún instalador: quien los tenga puede emitir licencias.
- **Pruebas aparte de lo real:** puertos alternativos y base temporal. Nada de probar en 80, 443, 3000 o 3443, ni sobre
  `server/data`, ni tocar los simuladores que el usuario tenga abiertos.
- **Los datos se conservan.** Antes de actualizar se copia la base; antes de borrar se mira qué hay y se confirma.
- **Solo la página web se publica en internet** (puerto 3842, por Cloudflare y ngrok). La consola, las cámaras y el buzón (8081) nunca:
  el buzón se atiende desde fuera por Tailscale, que es privado.
- **Identificadores internos sin cambiar:** servicios `OmniControlServer` y `OmniControlMediaMTX`, `C:\ProgramData\OmniControl`,
  `omnicontrol.db`, tópicos `omnicontrol/devices/…`, cookies, sales de cifrado y `appId`. Cambiarlos rompe instalaciones,
  dispositivos y datos cifrados.
- **Decisiones ya tomadas que parecen fallos** (primer ingreso de `admin` en blanco, segundo factor sin ofrecer): no se
  "corrigen". Están en `references/decisiones.md`.

## Recetas

**Corregir o agregar algo en una pantalla.** Casi toda la interfaz vive en `shared/` y la usan la web y el escritorio: un cambio
ahí llega a los dos. Configuración en `shared/pages/*Task.jsx`; operación en `shared/pages/ops/`. Una pantalla nueva se registra
en `shared/shell/views.jsx` y en el inicio (`shared/shell/Home.jsx`). Revísela en Rojo y Azul, tema claro y oscuro: ya hubo
diálogos ilegibles en una sola de esas cuatro combinaciones.

**Agregar una ruta de la API.** Router en `server/src/routes/`, lógica en `server/src/services/`, montaje en
`server/src/index.js` después de los guardas de sesión, licencia y módulo. Cada ruta exige permiso (`perms.js`), deja auditoría
(`audit(...)`), y si cambia configuración emite `config:changed`. Pregúntese qué pasa con licencia vencida: por defecto toda
escritura queda bloqueada en `license.js`, y una acción de operación, como abrir una puerta, necesita figurar entre las permitidas.

**Cambiar la base.** Solo de forma aditiva en `server/src/db.js`: `CREATE TABLE IF NOT EXISTS`, `addColumnIfMissing` y, para
cambios de datos, una migración única con marca en la tabla `meta` (`algo_v1`). Hay bases reales de muchas versiones atrás:
pruébelo con una base antigua, no solo con una vacía.

**Agregar un módulo a elección.** Se repite en `server/src/services/modules.js`, `server/src/routes/modules.js` (qué rutas bloquea),
`shared/modules.mjs`, `sitio/servidor/modulos.js` y la página de módulos de `desktop/build/installer.nsh`. Además necesita
permiso en `server/src/constants.js`, textos en `server/src/auditText.js` y su descripción en `sitio/plantillas/productos.html`. La mini aplicación de licencias no se toca:
lee la lista desde el `.req`.

**Publicar una versión.** Siga `references/publicar.md` de principio a fin. Para la numeración:
`python .claude/skills/omniguard/scripts/subir_version.py 1.27.0`.

## Comprobar antes de decir "listo"

- `cd omnicontrol/server && npm test` (Node 22). Si cambió el agente NVR o el sitio, también sus pruebas
  (`nvr-agent`: `npm test`; `sitio`: `node --test`).
- Lo visible se mira en pantalla con una instancia de prueba, no solo en las pruebas automáticas.
- Lo instalado se comprueba en el equipo: versión, servicios activos, datos iguales a los de antes y la función corregida.
- El informe al usuario dice qué quedó, qué no se pudo probar y qué le toca hacer a él.

## Mantener esta skill

Al cerrar una versión o una decisión importante, actualice la referencia que corresponda. Una decisión nueva del usuario va a
`decisiones.md` con su motivo; un dato pasajero (qué versión tiene cada equipo hoy) no va aquí: lo da `estado.py` y la memoria.
