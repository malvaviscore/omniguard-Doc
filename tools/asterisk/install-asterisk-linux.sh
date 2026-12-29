#!/bin/bash
# OmniGuard - instala Asterisk 20 en Linux (Debian/Ubuntu) para telefonia / intercomunicadores SIP.
#   sudo bash install-asterisk-linux.sh [IP_PUBLICA]
# Si el sistema no ofrece el paquete (Debian 13 / Raspberry Pi OS actual) lo compila desde el codigo oficial, con
# la suma SHA-256 fijada abajo. Se puede repetir: conserva la clave ARI y el certificado.
# Escribe /etc/asterisk/*.conf desde config/ y deja telephony.json en la carpeta de datos de OmniGuard (la del
# servicio omnicontrol, o la indicada en OMNICONTROL_DATA_DIR) para que el servidor lo importe al arrancar.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Ejecute como root (sudo)." >&2; exit 1; }
AQUI="$(cd "$(dirname "$0")" && pwd)"
AST_VERSION=20.22.0
AST_SHA256=ca4a5cbfa0e8b4fa683ae6aa8302769244b6208f1cc466e6025f89457df418e5

# Carpeta de datos y usuario del servicio OmniGuard: telephony.json tiene que quedar donde el servidor lo lee.
DATA="${OMNICONTROL_DATA_DIR:-}"
DUENO=""
if [ -f /etc/systemd/system/omnicontrol.service ]; then
  DUENO="$(systemctl show -p User --value omnicontrol)"
  WD="$(systemctl show -p WorkingDirectory --value omnicontrol)"
  if [ -z "$DATA" ] && [ -n "$WD" ]; then DATA="$WD/data"; fi
fi
DATA="${DATA:-/var/lib/omnicontrol}"
DUENO="${DUENO:-root}"
# Fuera de /home: el usuario asterisk no puede entrar en una carpeta personal.
AUDIOS=/var/lib/omnicontrol/sip-sounds
IP="${1:-$(hostname -I | awk '{print $1}')}"
[ -n "$IP" ] || { echo "No se pudo detectar la IP; pasela como argumento." >&2; exit 1; }
CIDR="$(echo "$IP" | awk -F. '{printf "%s.%s.%s.0/255.255.255.0", $1,$2,$3}')"
echo "IP publica: $IP (red $CIDR)"

# Avance para la barra superior de OmniGuard (services/telephony/installStatus.js). Se quita al terminar bien.
ESTADO="$DATA/asterisk-instalacion.json"
paso_estado() {
  [ -d "$DATA" ] || return 0
  printf '{"step":"%s","since":"%s","pid":%s}\n' "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$$" > "$ESTADO.tmp" \
    && chmod 644 "$ESTADO.tmp" && mv -f "$ESTADO.tmp" "$ESTADO" || true
}
al_salir() { if [ "$1" -ne 0 ]; then paso_estado failed; else rm -f "$ESTADO"; fi; }
trap 'al_salir $?' EXIT

paso_estado packages
export DEBIAN_FRONTEND=noninteractive
apt-get update -y

compilar_asterisk() {
  if [ -x /usr/sbin/asterisk ] && [ "$(/usr/sbin/asterisk -V)" = "Asterisk $AST_VERSION" ]; then
    echo "Asterisk $AST_VERSION ya esta instalado."
    return
  fi
  apt-get install -y --no-install-recommends build-essential pkg-config bzip2 patch curl openssl ca-certificates \
    libedit-dev libjansson-dev libsqlite3-dev uuid-dev libxml2-dev libssl-dev libsrtp2-dev
  local obra mem hilos
  obra="$(mktemp -d /var/tmp/omniguard-asterisk.XXXXXX)"
  echo "Descargando Asterisk $AST_VERSION (29 MB)..."
  paso_estado downloading
  curl -fsSL --retry 3 -o "$obra/asterisk.tar.gz" "https://downloads.asterisk.org/pub/telephony/asterisk/releases/asterisk-$AST_VERSION.tar.gz"
  echo "$AST_SHA256  $obra/asterisk.tar.gz" | sha256sum -c -
  tar -xzf "$obra/asterisk.tar.gz" -C "$obra"
  cd "$obra/asterisk-$AST_VERSION"
  # Un proceso por cada 500 MB de memoria, para no agotarla en equipos chicos.
  mem="$(awk '/MemTotal/ {print int($2/1024/500)}' /proc/meminfo)"
  hilos="$(nproc)"
  if [ "$mem" -lt "$hilos" ]; then hilos="$mem"; fi
  if [ "$hilos" -lt 1 ]; then hilos=1; fi
  echo "Compilando con $hilos procesos: puede tardar media hora en una Raspberry. Detalle: $obra/compilar.log"
  paso_estado compiling
  # Encadenado con &&: dentro de un "|| {...}" bash ignora set -e.
  {
    ./configure --prefix=/usr --libdir=/usr/lib --sysconfdir=/etc --localstatedir=/var --with-pjproject-bundled \
      && make menuselect.makeopts \
      && menuselect/menuselect --disable BUILD_NATIVE --disable-category MENUSELECT_ADDONS --disable-category MENUSELECT_TESTS \
        --disable-category MENUSELECT_CORE_SOUNDS --disable-category MENUSELECT_MOH --disable-category MENUSELECT_EXTRA_SOUNDS menuselect.makeopts \
      && make -j"$hilos" \
      && paso_estado installing \
      && make install
  } > "$obra/compilar.log" 2>&1 || { tail -n 25 "$obra/compilar.log" >&2; echo "Fallo la compilacion de Asterisk. Detalle: $obra/compilar.log" >&2; exit 1; }
  ldconfig
  cd "$AQUI"
  rm -rf "$obra"

  id asterisk >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /var/lib/asterisk --shell /usr/sbin/nologin asterisk
  mkdir -p /etc/asterisk /var/lib/asterisk /var/log/asterisk /var/spool/asterisk
  chown -R asterisk:asterisk /var/lib/asterisk /var/log/asterisk /var/spool/asterisk
  [ -f /etc/asterisk/asterisk.conf ] || printf '%s\n' '; OmniGuard: rutas de fabrica' '[options]' > /etc/asterisk/asterisk.conf
  [ -f /etc/asterisk/logger.conf ] || printf '%s\n' '; OmniGuard' '[general]' '[logfiles]' 'messages.log => notice,warning,error' > /etc/asterisk/logger.conf
  cat > /etc/systemd/system/asterisk.service <<'UNIDAD'
[Unit]
Description=Asterisk (telefonia de OmniGuard)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
RuntimeDirectory=asterisk
ExecStart=/usr/sbin/asterisk -f -U asterisk -G asterisk
Restart=on-failure
RestartSec=5
LimitNOFILE=65536
ProtectSystem=full
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIDAD
  systemctl daemon-reload
}

CANDIDATO="$(LC_ALL=C apt-cache policy asterisk | awk '/Candidate:/ {print $2}')"
if [ -z "$CANDIDATO" ] || [ "$CANDIDATO" = "(none)" ]; then
  echo "El sistema no ofrece el paquete asterisk: se compila la version $AST_VERSION."
  compilar_asterisk
else
  apt-get install -y asterisk openssl ca-certificates
fi

paso_estado configuring
# Al repetir la instalacion se conserva la clave: el servidor ya la importo.
ARI_PASS="$(awk -F= '/^\[/ {s=$0} s ~ /^\[omniguard\]/ && /^password=/ {print $2; exit}' /etc/asterisk/ari.conf 2>/dev/null | tr -dc 'A-Za-z0-9' || true)"
[ "${#ARI_PASS}" -ge 20 ] || ARI_PASS="$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-40)"
mkdir -p /etc/asterisk/keys /var/spool/asterisk/recording
chown asterisk:asterisk /var/spool/asterisk/recording  # grabación de llamadas (ARI bridges/record)
for f in ari.conf extensions.conf http.conf modules.conf pjsip.conf rtp.conf sorcery.conf; do
  sed -e "s|@@ARI_PASS@@|$ARI_PASS|g" -e "s|@@LAN_CIDR@@|$CIDR|g" "$AQUI/config/$f" > "/etc/asterisk/$f"
  chown root:asterisk "/etc/asterisk/$f"; chmod 640 "/etc/asterisk/$f"
done
if [ ! -f /etc/asterisk/keys/omniguard.crt ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -keyout /etc/asterisk/keys/omniguard.key -out /etc/asterisk/keys/omniguard.crt \
    -subj "/CN=OmniGuard Asterisk" -addext "subjectAltName=IP:$IP,IP:127.0.0.1,DNS:localhost"
fi
chown -R asterisk:asterisk /etc/asterisk/keys; chmod 640 /etc/asterisk/keys/omniguard.key
FP="$(openssl x509 -in /etc/asterisk/keys/omniguard.crt -noout -fingerprint -sha256 | cut -d= -f2)"

# Audios: los escribe OmniGuard y los lee Asterisk.
install -d -m 755 /var/lib/omnicontrol
install -d -m 755 -o "$DUENO" "$AUDIOS"
[ -d "$DATA" ] || install -d -m 755 -o "$DUENO" "$DATA"
umask 077
cat > "$DATA/telephony.json" <<EOF
{
  "enabled": true,
  "ariUrl": "http://127.0.0.1:8088",
  "ariUser": "omniguard",
  "ariPassword": "$ARI_PASS",
  "publicHost": "$IP",
  "certFingerprint": "$FP",
  "soundsDirLocal": "$AUDIOS",
  "soundsDirAsterisk": "$AUDIOS"
}
EOF
chown "$DUENO" "$DATA/telephony.json"
umask 022

# Firewall (si ufw esta activo)
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow 5060/udp; ufw allow 10000:10199/udp; ufw allow 8089/tcp
fi

paso_estado starting
systemctl enable asterisk
systemctl restart asterisk
echo "Asterisk instalado y en marcha. Reinicie el servicio OmniGuard para importar $DATA/telephony.json."