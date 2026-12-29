#!/usr/bin/env bash
# Instala n8n (solo 127.0.0.1:5678) y publica el sitio con los avisos. Uso: sudo bash 2-instalar-n8n.sh
# Al lado: n8n.env, flujo.json (con el destino), omniguard-n8n.container y sitio/ (version nueva del sitio).
set -uo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
IMG=docker.io/n8nio/n8n@sha256:2286ee087456bfec5921c6836645f8d9c7dff310780dee8bfa26e6dadada98e6
DAT=/var/lib/omniguard-n8n; ETC=/etc/omniguard-n8n; U=omniguard-n8n; NODE=/usr/local/bin/node
QUAD=/etc/containers/systemd/omniguard-n8n.container
AJUSTE=/etc/systemd/system/omniguard-sitio.service.d/30-avisos.conf
[ "$(id -u)" -eq 0 ] || { echo "Use sudo"; exit 1; }
decir() { echo "[$(date +%H:%M:%S)] $*"; }
fallar() { decir "FALLO: $*"; quitar; exit 1; }
quitar() {
  systemctl stop omniguard-n8n 2>/dev/null
  if [ -n "${NUEVO:-}" ]; then rm -f "$QUAD"; systemctl daemon-reload; decir "n8n quedo quitado. El sitio y OmniGuard siguen como estaban."; fi
}
probar() { for _ in $(seq 1 "$2"); do [ "$(curl -s -m 4 -o /dev/null -w '%{http_code}' "$1")" = "$3" ] && return 0; sleep 2; done; return 1; }
for f in n8n.env flujo.json omniguard-n8n.container publicar.sh sitio/servidor/avisos.js; do [ -f "$DIR/$f" ] || { echo "Falta $f"; exit 1; }; done
[ -f "$QUAD" ] || NUEVO=1

decir "1/5 Descargando n8n (unos 312 MB)..."
podman image exists "$IMG" || podman pull -q "$IMG" >/dev/null || fallar "no se pudo descargar la imagen"

decir "2/5 Usuario, carpetas y clave..."
id "$U" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir "$DAT" --shell /usr/sbin/nologin "$U"
UID_="$(id -u "$U")"; GID_="$(id -g "$U")"
install -d -m 700 -o "$U" -g "$U" "$DAT"; install -d -m 700 "$ETC"
install -m 600 "$DIR/n8n.env" "$ETC/n8n.env"
[ -s "$ETC/aviso-clave" ] || (umask 077; tr -dc 'A-Za-z0-9' </dev/urandom | head -c 48 > "$ETC/aviso-clave")

decir "3/5 Iniciando n8n por primera vez..."
install -d /etc/containers/systemd
sed "s/__UID__/$UID_/; s/__GID__/$GID_/" "$DIR/omniguard-n8n.container" > "$QUAD"
systemctl disable --now netavark-firewalld-reload.service netavark-dhcp-proxy.socket >/dev/null 2>&1 # las activa el paquete; aqui no se usan
iniciar() {
  systemctl daemon-reload; systemctl restart omniguard-n8n || { journalctl -u omniguard-n8n -n 8 --no-pager; fallar "no inicio"; }
  probar http://127.0.0.1:5678/healthz 90 200 || { journalctl -u omniguard-n8n -n 8 --no-pager; fallar "no responde"; }
}
iniciar
ss -ltnH | awk '{print $4}' | grep -E ':(5678|5679)$' | grep -qv '^127\.0\.0\.1:' && fallar "n8n quedo escuchando fuera de este equipo"

clave_lista() { python3 -c 'import sqlite3,sys
c=sqlite3.connect("file:"+sys.argv[1]+"/.n8n/database.sqlite?mode=ro",uri=True)
k={r[0] for r in c.execute("select type from deployment_key where status=\"active\"")}
sys.exit(0 if {"data_encryption","jwe.private-key"}<=k else 1)' "$1" 2>/dev/null; }
correr() { podman run --rm --network=host --user "$UID_:$GID_" --cap-drop=all --security-opt=no-new-privileges --read-only --tmpfs /tmp:rw,size=128m --env-file "$ETC/n8n.env" -v "$DAT:/datos" -v "$TMP:/entra:ro" --entrypoint n8n "$IMG" "$@" >>"$DIR/n8n-carga.log" 2>&1 || { tail -5 "$DIR/n8n-carga.log"; fallar "$1"; }; }
if [ ! -f "$ETC/flujo-cargado" ]; then
  # n8n crea su clave de cifrado unos segundos despues del primer arranque: sin ella no se pueden cargar credenciales.
  decir "4/5 Cargando el flujo de avisos (unos 2 minutos)..."
  lista=0; for _ in $(seq 60); do clave_lista "$DAT" && { lista=1; break; }; sleep 2; done
  [ "$lista" = 1 ] || fallar "n8n no creo su clave de cifrado"
  systemctl stop omniguard-n8n
  TMP="$(mktemp -d)"; chmod 700 "$TMP"; trap 'rm -rf "$TMP"' EXIT
  CL="$(cat "$ETC/aviso-clave")" SAL="$TMP/cred.json" "$NODE" -e '
    require("fs").writeFileSync(process.env.SAL, JSON.stringify([
      { id: "omniguardClave01", name: "Clave del sitio OmniGuard", type: "httpHeaderAuth", data: { name: "X-OmniGuard-Clave", value: process.env.CL } },
      { id: "omniguardCorreo1", name: "Gmail para avisos", type: "smtp", data: { host: "smtp.gmail.com", port: 465, secure: true, user: "", password: "" } }]))' || fallar "credenciales"
  cp "$DIR/flujo.json" "$TMP/flujo.json"; chown -R "$U:$U" "$TMP"
  correr import:credentials --input=/entra/cred.json
  correr import:workflow --input=/entra/flujo.json
  correr publish:workflow --id=omniguardSolicit1
  rm -rf "$TMP"; touch "$ETC/flujo-cargado"
  iniciar
else decir "4/5 El flujo ya estaba cargado: no se toca."; fi
activo=0; for _ in $(seq 60); do [ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:5678/webhook/omniguard-solicitud)" = 403 ] && { activo=1; break; }; sleep 2; done
[ "$activo" = 1 ] || fallar "el flujo no quedo activo"

decir "5/5 Publicando el sitio con los avisos..."
install -d "$(dirname "$AJUSTE")"
cat > "$AJUSTE" <<FIN
[Service]
LoadCredential=aviso-clave:$ETC/aviso-clave
Environment=AVISO_URL=http://127.0.0.1:5678/webhook/omniguard-solicitud
Environment=BANDEJA_URL=http://192.168.1.11:8081
FIN
systemctl daemon-reload
if ! bash "$DIR/publicar.sh"; then rm -f "$AJUSTE"; systemctl daemon-reload; systemctl restart omniguard-sitio; decir "El sitio volvio a la version anterior. n8n quedo instalado."; exit 1; fi
systemctl is-active omnicontrol mediamtx asterisk nftables omniguard-sitio omniguard-tunel omniguard-n8n | tr '\n' ' '; echo
free -m | awk 'NR==2{print "Memoria disponible: " $7 " MB"}'
decir "N8N INSTALADO. Ya puede cerrar esta ventana."
