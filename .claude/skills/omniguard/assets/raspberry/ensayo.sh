#!/usr/bin/env bash
# Ensayo sin sudo ni servicios: instala en una carpeta aparte y arranca con una copia de los datos en puertos alternativos.
set -euo pipefail
export PATH="$HOME/.local/node/bin:$PATH"
cd ~/instalacion-__VERSION__
E="$HOME/instalacion-__VERSION__/ensayo"
tr -d '\r' < omnicontrol-linux-__VERSION__-__PALETA__.tar.gz.sha256 | sha256sum -c -
[ -d omnicontrol-__VERSION__ ] || tar -xzf omnicontrol-linux-__VERSION__-__PALETA__.tar.gz
bash -n actualizar.sh
bash omnicontrol-__VERSION__/deploy/instalar-linux.sh --dir "$E" --sin-servicios --sin-mediamtx 2>&1 | grep -vE '^(Listo|Primer|Logs)' | tail -4
chmod 700 "$E"
R=~/omnicontrol/server/data
cp -r "$R/license" "$R/.secret" "$E/server/data/"
cd ~/omnicontrol/server
node -e '
const D = require("better-sqlite3"); const dest = process.argv[1];
new D("data/omnicontrol.db", { readonly: true }).backup(dest).then(() => {
  const d = new D(dest); const r = d.prepare("select value from meta where key = ?").get("telephony_settings");
  if (r) d.prepare("update meta set value = ? where key = ?").run(JSON.stringify({ ...JSON.parse(r.value), enabled: false }), "telephony_settings"); // no compite con el Asterisk real
  d.close(); console.log("datos copiados");
});' "$E/server/data/omnicontrol.db"
cd "$E/server"
env -u HTTP_PORT NODE_ENV=production PORT=3927 HTTP_PORT=3927 HTTPS_PORT=3928 HTTPS_FALLBACK_PORT=3929 MQTT_PORT=11927 MQTT_WS_PORT=11928 \
  MEDIAMTX_API=http://127.0.0.1:29997 timeout 45 node src/index.js > "$E/arranque.log" 2>&1 &
for _ in $(seq 40); do curl -s -o /dev/null http://127.0.0.1:3927/ && break; sleep 0.5; done
echo "inicio: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3927/)  licencia: $(curl -s http://127.0.0.1:3927/api/public/license 2>/dev/null | head -c 160)"
curl -s http://127.0.0.1:3927/ | grep -o 'assets/index-[^"]*\.js'
node -e '
const d = require("better-sqlite3")("data/omnicontrol.db", { readonly: true });
console.log("usuarios", d.prepare("select count(*) c from users").get().c, "| integridad", d.pragma("integrity_check", { simple: true }));'
H=http://127.0.0.1:3927
echo "cabeceras: $(curl -sI $H/ | grep -ciE '^(content-security-policy|x-frame-options|x-content-type-options|referrer-policy|permissions-policy):') de 5"
echo "otro origen: $(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Origin: http://otro.ejemplo' -H 'Content-Type: application/json' -d '{}' $H/api/auth/login) (esperado 403)  mismo origen: $(curl -s -o /dev/null -w '%{http_code}' -X POST -H "Origin: $H" -H 'Content-Type: application/json' -d '{"username":"no-existe","password":"x"}' $H/api/auth/login) (esperado 401)"
grep -iE "error|licen|escuch|puerto" "$E/arranque.log" | cut -c1-170 | head -12
kill %1 2>/dev/null || true; wait 2>/dev/null || true
echo "servicio real: $(systemctl is-active omnicontrol) $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1/)"
