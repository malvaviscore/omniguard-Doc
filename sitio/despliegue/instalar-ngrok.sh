#!/usr/bin/env bash
# Publica SOLO la página web de OmniGuard (puerto 3842) con un túnel de ngrok que arranca con el equipo.
#   sudo bash despliegue/instalar-ngrok.sh [su-nombre.ngrok-free.app]
# Sin la dirección fija (https://dashboard.ngrok.com/domains) ngrok puede dar una temporal, que cambia en cada reinicio.
# El token se escribe aquí, no se muestra y queda en un archivo que solo leen root y el servicio.
# Para quitarlo: sudo systemctl disable --now omniguard-tunel
set -euo pipefail

PUERTO=3842
SERV=omniguard-tunel
CONF=/etc/omniguard-tunel
REPO=https://ngrok-agent.s3.amazonaws.com
HUELLA=F0271FCF712CF2E39901F1A30E61D3BBAAEE37FE
parar() { echo; echo "SE DETUVO: $1" >&2; exit 1; }

FIJA="$(printf '%s' "${1:-}" | sed -E 's#^https?://##; s#/.*$##' | tr 'A-Z' 'a-z')"
[ -z "$FIJA" ] || [[ "$FIJA" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || parar "la dirección fija no es válida: $FIJA"
[ "$(id -u)" -eq 0 ] || parar "ejecute con sudo: sudo bash $0"
[ "$(curl -s -m 8 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PUERTO/")" = 200 ] || parar "la página web no responde en el puerto $PUERTO."

cat <<INFO

Se va a publicar en Internet la página web de OmniGuard (puerto $PUERTO).
  - No se publican la consola, las cámaras, la telefonía ni la bandeja.
  - Se instala ngrok desde su repositorio oficial (unos 10 MB).
Para cancelar: Ctrl+C.

INFO

# ---------- Token ----------
TOKEN=""
if [ -s "$CONF/ngrok.yml" ]; then
  read -r -p "Ya hay un token guardado. ¿Usar ese? [S/n] " R
  [[ "${R:-s}" =~ ^[Nn] ]] || TOKEN="$(sed -nE 's/^ +authtoken: *([^ ]+) *$/\1/p' "$CONF/ngrok.yml")"
  # Sin indicar otra, se conserva la dirección fija que ya estaba.
  [ -n "$FIJA" ] || FIJA="$(sed -nE 's#^    url: https://([^ ]+)$#\1#p' "$CONF/ngrok.yml")"
fi
while [ -z "$TOKEN" ]; do
  read -rs -p "Pegue su token de ngrok y presione Enter (no se verá): " TOKEN
  echo
  TOKEN="$(printf '%s' "$TOKEN" | tr -d '[:space:]')"
  if ! [[ "$TOKEN" =~ ^[A-Za-z0-9_-]{30,100}$ ]]; then
    echo "Eso no parece un token de ngrok. Cópielo de https://dashboard.ngrok.com/get-started/your-authtoken"
    TOKEN=""
  fi
done

# ---------- ngrok ----------
if ! command -v ngrok >/dev/null; then
  echo "== Instalando ngrok"
  T="$(mktemp -d)"
  trap 'rm -rf "$T"' EXIT
  curl -fsS -m 30 "$REPO/ngrok.asc" -o "$T/ngrok.asc"
  gpg --homedir "$T" --batch --with-colons --show-keys "$T/ngrok.asc" 2>/dev/null | grep -q "^fpr:.*:$HUELLA:" || parar "la firma del repositorio de ngrok no es la esperada."
  install -D -m 644 "$T/ngrok.asc" /etc/apt/keyrings/ngrok.asc
  echo "deb [signed-by=/etc/apt/keyrings/ngrok.asc] $REPO bookworm main" > /etc/apt/sources.list.d/ngrok.list
  # De ese repositorio solo se acepta el paquete ngrok.
  printf '%s\n' 'Package: *' 'Pin: origin ngrok-agent.s3.amazonaws.com' 'Pin-Priority: -10' '' 'Package: ngrok' 'Pin: origin ngrok-agent.s3.amazonaws.com' 'Pin-Priority: 500' > /etc/apt/preferences.d/ngrok
  apt-get update -qq -o Dir::Etc::sourcelist=/etc/apt/sources.list.d/ngrok.list -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ngrok >/dev/null
fi
NGROK="$(command -v ngrok)"
"$NGROK" version

# ---------- Cuenta y configuración ----------
id "$SERV" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$SERV"
install -d -m 750 -o root -g "$SERV" "$CONF"
N="$(mktemp "$CONF/.nuevo.XXXXXX")"
chmod 640 "$N"
chgrp "$SERV" "$N"
# printf es interno de bash: el token no aparece en la lista de procesos.
{
  printf '%s\n' 'version: 3' 'agent:' "  authtoken: $TOKEN" '  web_addr: false' '  remote_management: false' '  update_check: false' '  log: stdout' '  log_format: logfmt' '  log_level: info' \
    'endpoints:' '  - name: omniguard-sitio'
  [ -z "$FIJA" ] || printf '%s\n' "    url: https://$FIJA"
  printf '%s\n' '    upstream:' "      url: http://127.0.0.1:$PUERTO"
} > "$N"
mv "$N" "$CONF/ngrok.yml"
TOKEN=""
"$NGROK" config check --config "$CONF/ngrok.yml" >/dev/null || parar "ngrok no aceptó la configuración."

cat > "/etc/systemd/system/$SERV.service" <<UNIDAD
[Unit]
Description=Túnel de ngrok para la página web de OmniGuard
Wants=network-online.target
After=network-online.target omniguard-sitio.service

[Service]
User=$SERV
Group=$SERV
ExecStart=$NGROK start omniguard-sitio --config $CONF/ngrok.yml
Restart=always
RestartSec=15
NoNewPrivileges=true
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
UMask=0077
MemoryMax=200M

[Install]
WantedBy=multi-user.target
UNIDAD
systemctl daemon-reload
systemctl enable -q "$SERV"
DESDE="$(date '+%Y-%m-%d %H:%M:%S')"
systemctl restart "$SERV"

# ---------- Dirección pública ----------
echo "== Conectando con ngrok"
URL=""
for _ in $(seq 30); do
  L="$(journalctl -u "$SERV" --since "$DESDE" --no-pager -o cat)"
  URL="$(printf '%s\n' "$L" | grep -oE 'url=https://[A-Za-z0-9.-]+' | tail -1 | cut -d= -f2 || true)"
  [ -n "$URL" ] && break
  if printf '%s\n' "$L" | grep -q 'ERR_NGROK_'; then
    printf '%s\n' "$L" | grep -oE 'ERR_NGROK_[0-9]+' | sort -u
    systemctl disable -q --now "$SERV"
    parar "ngrok rechazó la conexión (código arriba). Revise el token y repita: se puede ejecutar de nuevo."
  fi
  sleep 1
done
if [ -z "$URL" ]; then
  journalctl -u "$SERV" --since "$DESDE" --no-pager -o cat | tail -8 | sed -E 's/authtoken[^ ]*/authtoken(oculto)/Ig'
  systemctl disable -q --now "$SERV"
  parar "ngrok no entregó una dirección en 30 segundos."
fi

# La dirección pública va en las vistas previas de enlaces.
printf '%s\n' '[Service]' "Environment=SITIO_URL=$URL" | install -D -m 644 /dev/stdin /etc/systemd/system/omniguard-sitio.service.d/20-url-publica.conf
systemctl daemon-reload
systemctl restart omniguard-sitio
sleep 2
echo
echo "PUBLICADA: $URL"
echo "Respuesta desde Internet: $(curl -s -m 15 -o /dev/null -w '%{http_code}' "$URL/") (200 = correcto)"
[ -n "$FIJA" ] || echo "Si es una dirección con números, es temporal: repita indicando la fija de https://dashboard.ngrok.com/domains"
echo "Ya puede cerrar esta ventana."
