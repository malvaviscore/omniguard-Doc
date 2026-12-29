# OmniGuard

Plataforma de seguridad electrónica: video, grabación, control de acceso, alarmas, automatizaciones, acreditaciones, informes y
telefonía. Antes se llamaba **OmniControl**; ese nombre sigue en identificadores internos que no se cambian.

Repositorio privado. Versión del código: la de `desktop/package.json`.

## Carpetas

| Carpeta | Qué contiene |
|---|---|
| **Aplicación** | |
| `server/` | Servidor: API, base de datos, MQTT, video, grabación, licencias y pruebas |
| `shared/` | Pantallas y componentes que comparten la web y el escritorio |
| `client/` | Entrada de la consola web |
| `desktop/` | Aplicación de escritorio para Windows (Electron) e instalador |
| `nvr-agent/` | Agente para un grabador dedicado |
| **Instalación** | |
| `deploy/`, `deploy-nvr/` | Instaladores de Linux: servidor, cortafuegos y grabador |
| `packaging/` | Compilación de instaladores en Rojo y Azul |
| `local-server/` | Servidor local para desarrollo en Windows |
| **Página web** | |
| `sitio/` | Página pública, bandeja de solicitudes, túneles, Tailscale y correos con n8n |
| **Herramientas** | |
| `tools/` | Simuladores de cámaras y de acceso, telefonía (Asterisk), mini aplicación de licencias y datos de prueba |
| **Hardware** | |
| `hardware/epsilon1/` | Lector EPSILON 1: diseño, placas, carcasa y prototipo |
| **Marca y documentos** | |
| `brand/` | Logos, manual de marca, plantillas, mascota y video |
| `docs/` | Manuales de usuario e instalación, planes por versión y formato de licencias |
| **Otros** | |
| `juego/` | «Operación Mapache», juego para PlayStation 1; no es parte del producto |
| `pendiente/` | Trabajo pausado: conector de BioStar X |
| `historico/` | OmniControl 1.0, la primera versión |
| `.claude/` | Instrucciones de trabajo para Claude Code |

Las carpetas de la aplicación se usan entre sí con rutas relativas: no las mueva por separado.

## Empezar

Necesita Node.js 22.

```bash
npm run install:all
npm run build
npm start
```

Las pruebas de tarjetas usan el simulador de acceso: ejecute también `npm install` en `tools/access-sim/`.

Pruebas: `npm test` en `server/` y `nvr-agent/`; `node --test` en `sitio/`. El detalle técnico está en
[README-tecnico.md](README-tecnico.md), que tiene partes antiguas.

## Lo que no está aquí, a propósito

- La clave que firma las licencias (`.ogkey`), contraseñas, bases de datos y datos de instalaciones.
- Los instaladores y programas compilados: se generan con `packaging/`.
- Los binarios de terceros y los videos de los simuladores.
- La auditoría de seguridad.

Para actualizar esta copia desde el proyecto: `python omnicontrol/tools/github/exportar.py`. Después se revisa, se hace commit y se sube.
