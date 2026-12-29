# OmniGuard NVR - agente

Agente del nodo de grabacion (sin dependencias, solo Node 20+). Lo instalan `OmniGuard-NVR-Setup-<ver>.exe` (Windows) o
`deploy-nvr/instalar-nvr-linux.sh` (Linux) junto con MediaMTX.

- Puerto 9810 (variable `NVR_PORT`). Todos los pedidos del servidor central llevan `X-OG-Timestamp` y `X-OG-Signature`
  (HMAC-SHA256 con la clave del nodo; se rechaza si difiere mas de 60 s). `/auth` solo acepta a MediaMTX en loopback.
- `GET /status`, `GET /cameras`, `PUT|DELETE /cameras/:path`, `POST|DELETE|PATCH /whep/:path[/:sesion]`,
  `GET /playback/list`, `GET /playback/get`, `POST /auth`.
- La clave de emparejamiento se genera en el primer arranque en `<datos>/agent.json`: `node src/index.js --show-key`.
- Pruebas: `npm test`.
