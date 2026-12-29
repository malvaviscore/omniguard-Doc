#!/usr/bin/env bash
# Instalacion / actualizacion del nodo NVR de OmniGuard en Linux (Debian / Ubuntu / Raspberry Pi OS, con systemd).
#
#   tar -xzf omniguard-nvr-linux-<version>.tar.gz
#   cd omniguard-nvr-<version>
#   sudo bash deploy-nvr/instalar-nvr-linux.sh [--grabaciones /mnt/discos/grabaciones] [--puerto 9810] [--sin-mediamtx] [--sin-servicios]
#   sudo bash deploy-nvr/instalar-nvr-linux.sh --desinstalar [--borrar-datos] [--borrar-grabaciones]
#     Las grabaciones solo se borran con --borrar-grabaciones.
#
# - Requiere Node.js 20 o superior (no lo instala), curl, tar y sha256sum. MediaMTX v1.22.1 se descarga de la
#   release oficial y se verifica contra checksums.sha256.
# - Programa en /opt/omniguard-nvr, datos (clave de emparejamiento, estado) en /var/lib/omniguard-nvr,
#   configuracion en /etc/omniguard-nvr y grabaciones en --grabaciones (por defecto /var/lib/omniguard-nvr/recordings).
# - Servicios systemd: omniguard-nvr-mediamtx y omniguard-nvr-agent (usuario de sistema omniguard-nvr, sin shell).
# - Muestra la clave de emparejamiento al terminar; despues: omniguard-nvr-clave
# - Puertos a abrir en el firewall del equipo: 9810/tcp (agente), 8889/tcp (video), 8189/tcp y 8189/udp (medios).
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP=/opt/omniguard-nvr
DATA=/var/lib/omniguard-nvr
CFG=/etc/omniguard-nvr
SVCUSER=omniguard-nvr
GRAB=""
PUERTO=9810
MTX=1
SVC=1
DESINST=0
BORRAR=0
BORRAR_GRAB=0
while [ $# -gt 0 ]; do
  case "$1" in
    --grabaciones) GRAB="${2:-}"; [ -n "$GRAB" ] || { echo "Falta la ruta de --grabaciones"; exit 1; }; shift 2 ;;
    --puerto) PUERTO="${2:-}"; shift 2 ;;
    --sin-mediamtx) MTX=0; shift ;;
    --sin-servicios) SVC=0; shift ;;
    --desinstalar) DESINST=1; shift ;;
    --borrar-datos) BORRAR=1; shift ;;
    --borrar-grabaciones) BORRAR_GRAB=1; shift ;;
    *) echo "Opcion desconocida: $1"; exit 1 ;;
  esac
done
[ "$(id -u)" -eq 0 ] || { echo "Ejecutar como root: sudo bash $0 $*"; exit 1; }
case "$PUERTO" in ''|*[!0-9]*) echo "Puerto invalido: $PUERTO"; exit 1 ;; esac

# ---------- Desinstalar ----------
if [ "$DESINST" = 1 ]; then
  for s in omniguard-nvr-agent omniguard-nvr-mediamtx; do
    systemctl disable --now "$s" >/dev/null 2>&1 || true
    rm -f "/etc/systemd/system/$s.service"
  done
  systemctl daemon-reload || true
  # La carpeta de grabaciones elegida se lee antes de borrar la configuracion.
  REC="$DATA/recordings"
  if [ -f "$CFG/grabaciones" ]; then REC="$(cat "$CFG/grabaciones")"; fi
  [ -n "$GRAB" ] && REC="$GRAB"
  REC="$(realpath -m "$REC")"
  rm -rf "$APP" "$CFG" /usr/local/bin/omniguard-nvr-clave
  if [ "$BORRAR_GRAB" = 1 ]; then
    for d in "$DATA/recordings" "$REC"; do
      # Nunca la raiz ni una carpeta de primer nivel (/mnt, /home, /srv...).
      case "$d" in
        /*/?*) rm -rf "$d"; echo "Grabaciones eliminadas: $d" ;;
        *) echo "No se borra $d (carpeta demasiado general): borre su contenido a mano." ;;
      esac
    done
  fi
  if [ "$BORRAR" = 1 ]; then
    if [ -d "$DATA" ]; then
      # Todo menos las carpetas de grabaciones que esten dentro de los datos.
      CONSERVAR=()
      if [ "$BORRAR_GRAB" = 0 ]; then
        for d in "$DATA/recordings" "$REC"; do
          case "$d/" in
            "$DATA/") CONSERVAR+=("$DATA") ;;
            "$DATA"/*) resto="${d#"$DATA"/}"; CONSERVAR+=("$DATA/${resto%%/*}") ;;
          esac
        done
      fi
      for x in "$DATA"/* "$DATA"/.[!.]* "$DATA"/..?*; do
        { [ -e "$x" ] || [ -L "$x" ]; } || continue
        guardar=0
        for k in ${CONSERVAR[@]+"${CONSERVAR[@]}"}; do
          if [ "$x" = "$k" ] || [ "$DATA" = "$k" ]; then guardar=1; fi
        done
        [ "$guardar" = 1 ] || rm -rf "$x"
      done
      rmdir "$DATA" 2>/dev/null || true
    fi
    echo "Datos (clave y estado) eliminados de $DATA"
  else
    echo "Datos (clave y estado) conservados en $DATA"
  fi
  [ "$BORRAR_GRAB" = 1 ] || echo "Las grabaciones no se borran ($REC). Para borrarlas: --borrar-grabaciones."
  exit 0
fi

# ---------- Requisitos ----------
NODE="$(command -v node || true)"
[ -z "$NODE" ] && { echo "Falta Node.js 20 o superior. Instalarlo primero (https://nodejs.org)."; exit 1; }
NV="$("$NODE" -p 'process.versions.node.split(".")[0]')"
[ "$NV" -lt 20 ] && { echo "Se requiere Node.js 20 o superior (hay $("$NODE" -v))."; exit 1; }
[ -f "$SRC/nvr-agent/src/index.js" ] || { echo "No se encuentra nvr-agent/src/index.js: ejecutar desde la carpeta extraida del paquete."; exit 1; }

if [ -z "$GRAB" ]; then
  # Reinstalacion: conserva la carpeta elegida antes
  if [ -f "$CFG/grabaciones" ]; then GRAB="$(cat "$CFG/grabaciones")"; else GRAB="$DATA/recordings"; fi
fi
GRAB="$(realpath -m "$GRAB")"

# ---------- Usuario y carpetas ----------
if ! id "$SVCUSER" >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin "$SVCUSER"
fi
mkdir -p "$APP" "$DATA" "$CFG" "$GRAB"
chown "$SVCUSER":"$SVCUSER" "$DATA" "$GRAB"
chmod 700 "$DATA"
echo "$GRAB" > "$CFG/grabaciones"

# ---------- Agente ----------
if [ "$SVC" = 1 ]; then systemctl stop omniguard-nvr-agent >/dev/null 2>&1 || true; fi
rm -rf "$APP/agent"
mkdir -p "$APP/agent" "$APP/bin"
cp -a "$SRC/nvr-agent/src" "$SRC/nvr-agent/package.json" "$APP/agent/"
cp "$SRC/nvr-agent/mediamtx.yml.tpl" "$APP/mediamtx.yml.tpl"
[ -f "$SRC/VERSION" ] && cp "$SRC/VERSION" "$APP/"
chown -R root:root "$APP"
chmod -R go-w "$APP"

# ---------- MediaMTX ----------
if [ "$MTX" = 1 ] && [ ! -x "$APP/bin/mediamtx" ]; then
  V=v1.22.1
  case "$(uname -m)" in
    aarch64|arm64) A=linux_arm64 ;;
    x86_64|amd64) A=linux_amd64 ;;
    armv7l) A=linux_armv7 ;;
    *) echo "Arquitectura no soportada para MediaMTX: $(uname -m)"; exit 1 ;;
  esac
  T="$(mktemp -d)"
  echo "Descargando MediaMTX $V ($A)..."
  (cd "$T" && curl -fsSLO "https://github.com/bluenviron/mediamtx/releases/download/$V/mediamtx_${V}_${A}.tar.gz" \
    && curl -fsSLO "https://github.com/bluenviron/mediamtx/releases/download/$V/checksums.sha256" \
    && sha256sum -c --ignore-missing checksums.sha256 \
    && tar -xzf "mediamtx_${V}_${A}.tar.gz" mediamtx)
  install -m 755 "$T/mediamtx" "$APP/bin/mediamtx"
  rm -rf "$T"
fi
[ -x "$APP/bin/mediamtx" ] || { echo "No hay MediaMTX en $APP/bin/mediamtx (quite --sin-mediamtx o copielo ahi)."; exit 1; }

# ---------- Clave de emparejamiento (se conserva si existe) ----------
runas() { sudo -u "$SVCUSER" env NVR_DATA_DIR="$DATA" NVR_RECORDINGS_DIR="$GRAB" "$@"; }
if command -v sudo >/dev/null 2>&1; then
  runas "$NODE" "$APP/agent/src/index.js" --init-key
else
  su -s /bin/sh "$SVCUSER" -c "NVR_DATA_DIR='$DATA' '$NODE' '$APP/agent/src/index.js' --init-key"
fi

# ---------- mediamtx.yml (IP LAN + carpeta de grabaciones + puerto del agente) ----------
IPS="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' | sed 's/.*/"&"/' | paste -sd, - || true)"
HOSTS="${IPS:+$IPS,}\"127.0.0.1\""
sed -e "s#__AGENT_PORT__#$PUERTO#g" -e "s#__LAN_HOSTS__#$HOSTS#g" -e "s#__RECORDINGS_DIR__#$GRAB#g" "$APP/mediamtx.yml.tpl" > "$CFG/mediamtx.yml"
chmod 644 "$CFG/mediamtx.yml"

# ---------- Ayudante para ver la clave ----------
cat > /usr/local/bin/omniguard-nvr-clave <<HELP
#!/bin/sh
# Muestra la clave de emparejamiento del NVR (OmniGuard > Dispositivos > Agregar NVR). Es secreta.
if [ "\$(id -u)" -ne 0 ]; then exec sudo "\$0" "\$@"; fi
exec sudo -u $SVCUSER env NVR_DATA_DIR=$DATA $NODE $APP/agent/src/index.js --show-key
HELP
chmod 755 /usr/local/bin/omniguard-nvr-clave

# ---------- Servicios systemd ----------
if [ "$SVC" = 1 ]; then
  cat > /etc/systemd/system/omniguard-nvr-mediamtx.service <<UNIT
[Unit]
Description=OmniGuard NVR - MediaMTX (grabacion y video)
After=network-online.target
Wants=network-online.target

[Service]
User=$SVCUSER
WorkingDirectory=$APP
ExecStart=$APP/bin/mediamtx $CFG/mediamtx.yml
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$GRAB

[Install]
WantedBy=multi-user.target
UNIT
  cat > /etc/systemd/system/omniguard-nvr-agent.service <<UNIT
[Unit]
Description=OmniGuard NVR - agente (control firmado, video y reproduccion)
After=network-online.target omniguard-nvr-mediamtx.service
Wants=network-online.target

[Service]
User=$SVCUSER
WorkingDirectory=$APP/agent
Environment=NODE_ENV=production
Environment=NVR_PORT=$PUERTO
Environment=NVR_DATA_DIR=$DATA
Environment=NVR_RECORDINGS_DIR=$GRAB
ExecStart=$NODE src/index.js
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
ProtectSystem=full
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA $GRAB

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable omniguard-nvr-mediamtx omniguard-nvr-agent >/dev/null 2>&1
  systemctl restart omniguard-nvr-mediamtx
  systemctl restart omniguard-nvr-agent
  sleep 3
  systemctl --no-pager --lines=0 status omniguard-nvr-agent || true
fi

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "Listo. NVR en ${IP:-<ip>} (agente en el puerto $PUERTO). Grabaciones: $GRAB"
echo
echo "Clave de emparejamiento (escribirla en OmniGuard > Dispositivos > Agregar NVR; es secreta):"
echo
echo "    $(sudo -u "$SVCUSER" env NVR_DATA_DIR="$DATA" "$NODE" "$APP/agent/src/index.js" --show-key 2>/dev/null || su -s /bin/sh "$SVCUSER" -c "NVR_DATA_DIR='$DATA' '$NODE' '$APP/agent/src/index.js' --show-key")"
echo
echo "Para verla otra vez:  omniguard-nvr-clave"
echo "Firewall (abrir si hay uno activo): $PUERTO/tcp, 8889/tcp, 8189/tcp y 8189/udp"
echo "Logs: journalctl -u omniguard-nvr-agent -f   |   journalctl -u omniguard-nvr-mediamtx -f"
