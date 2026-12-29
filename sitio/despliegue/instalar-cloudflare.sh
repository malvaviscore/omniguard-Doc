#!/usr/bin/env bash
# Publica SOLO la página web de OmniGuard (puerto 3842) en su dominio, con un túnel de Cloudflare que arranca con el equipo.
#   sudo bash despliegue/instalar-cloudflare.sh sudominio.cl
# Antes: el dominio activo en Cloudflare y un túnel creado en Networking > Tunnels (de ahí sale el token).
# El token se escribe aquí, no se muestra y queda en un archivo que solo lee root.
# Se puede ejecutar de nuevo: conserva el token y retoma donde quedó.
# Para quitarlo: sudo systemctl disable --now omniguard-cloudflare
set -euo pipefail

PUERTO=3842
SERV=omniguard-cloudflare
CONF=/etc/omniguard-cloudflare
METRICAS=127.0.0.1:20241
REPO=https://pkg.cloudflare.com
HUELLA=CC94B39C77AE7342A68B89628A682D308D4E5E73
ESPERA="${ESPERA:-900}"
parar() { echo; echo "SE DETUVO: $1" >&2; exit 1; }

DOM="$(printf '%s' "${1:-}" | sed -E 's#^https?://##; s#/.*$##' | tr 'A-Z' 'a-z')"
[[ "$DOM" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || parar "indique el dominio: sudo bash $0 sudominio.cl"
[ "$(id -u)" -eq 0 ] || parar "ejecute con sudo: sudo bash $0 $DOM"
[ "$(curl -s -m 8 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PUERTO/")" = 200 ] || parar "la página web no responde en el puerto $PUERTO."

cat <<INFO

Se va a publicar la página web de OmniGuard en https://$DOM (puerto $PUERTO).
  - No se publican la consola, las cámaras, la telefonía, la bandeja ni n8n.
  - Se instala cloudflared desde el repositorio oficial de Cloudflare (unos 18 MB).
  - La dirección de ngrok sigue funcionando.
Para cancelar: Ctrl+C.

INFO

# ---------- Token ----------
TOKEN=""
if [ -s "$CONF/token" ]; then
  read -r -p "Ya hay un token guardado. ¿Usar ese? [S/n] " R
  [[ "${R:-s}" =~ ^[Nn] ]] || TOKEN="$(cat "$CONF/token")"
fi
while [ -z "$TOKEN" ]; do
  read -rs -p "Pegue el token del túnel (o el comando completo que muestra Cloudflare) y presione Enter (no se verá): " TOKEN
  echo
  # Sirve el token solo o el comando entero: el token empieza siempre con eyJ.
  TOKEN="$(printf '%s' "$TOKEN" | grep -oE 'eyJ[A-Za-z0-9+/_=-]{60,}' | tail -1 || true)"
  if [[ "$(printf '%s' "$TOKEN" | tr '_-' '/+' | base64 -d 2>/dev/null || true)" != *'"t":'* ]]; then
    echo "Eso no parece un token de túnel. Cópielo de nuevo desde Cloudflare: Networking > Tunnels."
    TOKEN=""
  fi
done

# ---------- cloudflared ----------
if ! command -v cloudflared >/dev/null; then
  echo "== Instalando cloudflared"
  T="$(mktemp -d)"
  trap 'rm -rf "$T"' EXIT
  curl -fsS -m 30 "$REPO/cloudflare-main.gpg" -o "$T/cloudflare.gpg"
  HUELLAS="$(gpg --homedir "$T" --batch --with-colons --show-keys "$T/cloudflare.gpg" 2>/dev/null | awk -F: '$1=="pub"{p=1} $1=="fpr"&&p{print $10; p=0}')"
  [ "$HUELLAS" = "$HUELLA" ] || parar "la firma del repositorio de Cloudflare no es la esperada."
  install -D -m 644 "$T/cloudflare.gpg" /etc/apt/keyrings/cloudflare.gpg
  echo "deb [signed-by=/etc/apt/keyrings/cloudflare.gpg] $REPO/cloudflared any main" > /etc/apt/sources.list.d/cloudflared.list
  # De ese repositorio solo se acepta el paquete cloudflared.
  printf '%s\n' 'Package: *' 'Pin: origin pkg.cloudflare.com' 'Pin-Priority: -10' '' 'Package: cloudflared' 'Pin: origin pkg.cloudflare.com' 'Pin-Priority: 500' > /etc/apt/preferences.d/cloudflared
  apt-get update -qq -o Dir::Etc::sourcelist=/etc/apt/sources.list.d/cloudflared.list -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq cloudflared >/dev/null
fi
CF="$(command -v cloudflared)"
"$CF" --version

# ---------- Cuenta, token y límites de salida ----------
id "$SERV" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$SERV"
install -d -m 700 -o root -g root "$CONF"
N="$(mktemp "$CONF/.nuevo.XXXXXX")"
chmod 600 "$N"
# printf es interno de bash: el token no aparece en la lista de procesos.
printf '%s' "$TOKEN" > "$N"
mv "$N" "$CONF/token"
TOKEN=""

# Las rutas del túnel se editan desde Cloudflare. Este límite hace que, aunque alguien entrara a esa cuenta,
# el túnel solo alcance la página web: ni la consola, ni la bandeja, ni n8n, ni los equipos de la red.
# Usa el número de usuario, no el nombre: si la cuenta se borrara, un nombre haría fallar todo el cortafuegos.
cat > "$CONF/salida.nft" <<REGLAS
table inet omniguard_cloudflare
delete table inet omniguard_cloudflare
table inet omniguard_cloudflare {
	chain tunel {
		ct state established,related accept
		ip daddr 127.0.0.1 tcp dport $PUERTO accept
		meta l4proto { tcp, udp } th dport 53 accept
		ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 224.0.0.0/3 } counter reject
		ip6 daddr { ::/127, fc00::/7, fe80::/10, ff00::/8 } counter reject
		tcp dport { 443, 7844 } accept
		udp dport 7844 accept
		counter reject
	}
	chain salida {
		type filter hook output priority filter; policy accept;
		meta skuid $(id -u "$SERV") jump tunel
	}
}
REGLAS
nft -c -f "$CONF/salida.nft" || parar "el límite de salida del túnel no es válido."
# "nftables" borra todas las reglas al recargarse: se incluye este archivo para que vuelva con las demás.
LINEA="include \"$CONF/*.nft\""
if [ -f /etc/nftables.conf ] && ! grep -qxF "$LINEA" /etc/nftables.conf; then
  cp -p /etc/nftables.conf "/etc/nftables.conf.antes-cloudflare"
  printf '\n# Límite de salida del túnel de Cloudflare\n%s\n' "$LINEA" >> /etc/nftables.conf
  nft -c -f /etc/nftables.conf || { cp -p /etc/nftables.conf.antes-cloudflare /etc/nftables.conf; parar "el cortafuegos no aceptó el cambio; se dejó como estaba."; }
fi

cat > "/etc/systemd/system/$SERV.service" <<UNIDAD
[Unit]
Description=Túnel de Cloudflare para la página web de OmniGuard
Wants=network-online.target
After=network-online.target nftables.service omniguard-sitio.service

[Service]
User=$SERV
Group=$SERV
LoadCredential=token:$CONF/token
ExecStartPre=+/usr/sbin/nft -f $CONF/salida.nft
ExecStart=$CF tunnel --no-autoupdate --metrics $METRICAS run --token-file %d/token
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
systemctl restart "$SERV" || true

# ---------- Conexión con Cloudflare ----------
echo "== Conectando con Cloudflare"
LISTO=""
for _ in $(seq 45); do
  [ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' "http://$METRICAS/ready" || true)" = 200 ] && { LISTO=1; break; }
  sleep 1
done
if [ -z "$LISTO" ]; then
  journalctl -u "$SERV" --since "$DESDE" --no-pager -o cat | grep -E 'ERR|error|Failed' | tail -6 | sed -E 's/eyJ[A-Za-z0-9+\/_=-]+/(oculto)/g' || true
  systemctl disable -q --now "$SERV"
  parar "el túnel no se conectó en 45 segundos. Si el token es incorrecto, repita y responda n para escribir otro."
fi
echo "TÚNEL CONECTADO."

# ---------- Ruta pública ----------
# Se pregunta el DNS por HTTPS: el del router puede recordar un rato que el nombre no existía.
MARCA="$(curl -s -m 8 "http://127.0.0.1:$PUERTO/" | grep -oiE '<title>[^<]+' | head -1 || true)"
[ -n "$MARCA" ] || parar "no pude leer el título de la página local."
publica() {
  local pagina
  pagina="$(curl -s -m 12 --doh-url https://1.1.1.1/dns-query "https://$1/" 2>/dev/null || true)"
  [[ "$pagina" == *"$MARCA"* ]]
}

if ! publica "$DOM"; then
  cat <<RUTA

Ahora, en Cloudflare: Networking > Tunnels > su túnel > Routes > Add route > Published application
  1) Subdomain: vacío     Domain: $DOM    Service URL: http://127.0.0.1:$PUERTO
  2) Subdomain: www       Domain: $DOM    Service URL: http://127.0.0.1:$PUERTO

Deje esta ventana abierta: espero hasta $((ESPERA / 60)) minutos a que la página responda.
RUTA
  FIN=$((SECONDS + ESPERA))
  until publica "$DOM"; do
    [ "$SECONDS" -lt "$FIN" ] || parar "https://$DOM todavía no muestra la página. El túnel quedó conectado: revise la ruta y repita este mismo comando."
    printf '.'
    sleep 10
  done
  echo
fi

# La dirección pública va en los enlaces de los correos y en las vistas previas.
URLCONF=/etc/systemd/system/omniguard-sitio.service.d/20-url-publica.conf
if ! grep -qxF "Environment=SITIO_URL=https://$DOM" "$URLCONF" 2>/dev/null; then
  [ ! -f "$URLCONF" ] || cp -p "$URLCONF" "$CONF/url-anterior.conf"
  printf '%s\n' '[Service]' "Environment=SITIO_URL=https://$DOM" | install -D -m 644 /dev/stdin "$URLCONF"
  systemctl daemon-reload
  systemctl restart omniguard-sitio
  sleep 3
fi
publica "$DOM" || parar "la página dejó de responder después de cambiar la dirección. Avise antes de seguir."

echo
echo "PUBLICADA: https://$DOM"
if publica "www.$DOM"; then echo "También responde: https://www.$DOM"; else echo "Falta la ruta de www.$DOM (opcional)."; fi
systemctl is-active omnicontrol mediamtx asterisk nftables omniguard-sitio omniguard-tunel omniguard-n8n "$SERV" | tr '\n' ' '; echo
echo "Ya puede cerrar esta ventana."
