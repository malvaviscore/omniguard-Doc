#!/usr/bin/env bash
# Carga los flujos de solicitudes y de correos a clientes en n8n, y publica el sitio. Uso: sudo bash 3-actualizar-flujos.sh
# Al lado: flujo-solicitudes.json, flujo-cliente.json, remitente (una linea), publicar.sh y sitio/ (version nueva).
# Conserva la cuenta, la credencial de Gmail y el destino de los avisos. Si algo falla, todo vuelve a como estaba.
set -uo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
IMG=docker.io/n8nio/n8n@sha256:2286ee087456bfec5921c6836645f8d9c7dff310780dee8bfa26e6dadada98e6
DAT=/var/lib/omniguard-n8n; ETC=/etc/omniguard-n8n; U=omniguard-n8n; NODE=/usr/local/bin/node
AJUSTE=/etc/systemd/system/omniguard-sitio.service.d/30-avisos.conf
GANCHO=http://127.0.0.1:5678/webhook
[ "$(id -u)" -eq 0 ] || { echo "Use sudo"; exit 1; }
for f in flujo-solicitudes.json flujo-cliente.json remitente publicar.sh sitio/servidor/correos.js; do [ -f "$DIR/$f" ] || { echo "Falta $f"; exit 1; }; done
[ -f "$ETC/aviso-clave" ] && [ -f "$AJUSTE" ] || { echo "n8n no esta instalado: use 2-instalar-n8n.sh"; exit 1; }
decir() { echo "[$(date +%H:%M:%S)] $*"; }
UID_="$(id -u "$U")"; GID_="$(id -g "$U")"
TMP="$(mktemp -d)"; chmod 700 "$TMP"
RESP="$ETC/respaldo-$(date +%Y%m%d-%H%M%S)"; mkdir -m 700 "$RESP"
trap 'rm -rf "$TMP"' EXIT
LISTO=
volver() {
  decir "FALLO: $*"
  systemctl stop omniguard-n8n
  if [ -n "$LISTO" ]; then find "$DAT" -mindepth 1 -delete; tar -C "$DAT" -xpf "$RESP/n8n.tar"; fi
  cp -p "$RESP/30-avisos.conf" "$AJUSTE"; systemctl daemon-reload
  systemctl start omniguard-n8n; systemctl restart omniguard-sitio
  decir "Se restauro la version anterior de n8n y de los avisos."
  exit 1
}
correr() { podman run --rm --network=host --user "$UID_:$GID_" --cap-drop=all --security-opt=no-new-privileges --read-only --tmpfs /tmp:rw,size=128m --env-file "$ETC/n8n.env" -v "$DAT:/datos" -v "$TMP:/entra" --entrypoint n8n "$IMG" "$@" >>"$TMP/carga.log" 2>&1 || { tail -5 "$TMP/carga.log"; volver "$1"; }; }
activo() { for _ in $(seq 90); do [ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' -X POST "$GANCHO/$1")" = 403 ] && return 0; sleep 2; done; return 1; }

decir "1/4 Respaldando n8n..."
cp -p "$AJUSTE" "$RESP/30-avisos.conf"
systemctl stop omniguard-n8n
tar -C "$DAT" -cpf "$RESP/n8n.tar" . || volver "respaldo"
LISTO=1

decir "2/4 Cargando los flujos (unos 2 minutos)..."
chown "$U:$U" "$TMP"
correr export:workflow --id=omniguardSolicit1 --output=/entra/actual.json
DIR="$DIR" TMP="$TMP" "$NODE" -e '
  const fs = require("fs"), { DIR, TMP } = process.env;
  const actual = [JSON.parse(fs.readFileSync(TMP + "/actual.json", "utf8"))].flat()[0];
  const destino = actual.nodes.find((n) => n.type.endsWith(".emailSend")).parameters.toEmail;
  const remitente = fs.readFileSync(DIR + "/remitente", "utf8").trim();
  const correo = /^[^\s@"<>]+@[^\s@"<>]+$/;
  if (!correo.test(destino) || !correo.test(remitente)) throw new Error("falta el destino o el remitente");
  const leer = (f) => JSON.parse(fs.readFileSync(DIR + "/" + f, "utf8").replaceAll("__DESTINO__", destino).replaceAll("__REMITENTE__", remitente));
  fs.writeFileSync(TMP + "/flujos.json", JSON.stringify([...leer("flujo-solicitudes.json"), ...leer("flujo-cliente.json")]));' || volver "no se pudieron preparar los flujos"
chown "$U:$U" "$TMP/flujos.json"
correr import:workflow --input=/entra/flujos.json
correr publish:workflow --id=omniguardSolicit1
correr publish:workflow --id=omniguardCliente1

decir "3/4 Iniciando n8n..."
systemctl start omniguard-n8n || volver "n8n no inicio"
activo omniguard-solicitud && activo omniguard-cliente || volver "los flujos no quedaron activos"

decir "4/4 Publicando el sitio..."
grep -q '^Environment=CORREO_URL=' "$AJUSTE" || echo "Environment=CORREO_URL=$GANCHO/omniguard-cliente" >> "$AJUSTE"
systemctl daemon-reload
bash "$DIR/publicar.sh" || volver "el sitio nuevo no respondio"
systemctl is-active omnicontrol mediamtx asterisk nftables omniguard-sitio omniguard-tunel omniguard-n8n | tr '\n' ' '; echo
free -m | awk 'NR==2{print "Memoria disponible: " $7 " MB"}'
decir "LICENCIAS POR CORREO INSTALADAS. Ya puede cerrar esta ventana."
