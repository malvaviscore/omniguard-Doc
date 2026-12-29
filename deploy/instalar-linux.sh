#!/usr/bin/env bash
# Instalacion / actualizacion manual de OmniGuard en Linux (Raspberry Pi OS / Debian / Ubuntu).
#
#   tar -xzf omnicontrol-linux-<version>.tar.gz
#   cd omnicontrol-<version>
#   bash deploy/instalar-linux.sh [--dir ~/omnicontrol] [--sin-mediamtx] [--sin-servicios]
#
# - Requiere Node.js 22 (node -v) y npm. No los instala.
# - Si ya existe una instalacion: hace copia en ~/omnicontrol-backup-<fecha> y CONSERVA server/data
#   (base de datos, .secret, licencia) y deploy/mediamtx.yml (IP configurada).
# - Pide sudo solo para instalar/reiniciar los servicios systemd.
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$HOME/omnicontrol"
MTX=1
SVC=1
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DEST="$2"; shift 2 ;;
    --sin-mediamtx) MTX=0; shift ;;
    --sin-servicios) SVC=0; shift ;;
    *) echo "Opcion desconocida: $1"; exit 1 ;;
  esac
done
DEST="$(realpath -m "$DEST")"
[ "$SRC" = "$DEST" ] && { echo "Ejecutar desde la carpeta extraida, no desde $DEST"; exit 1; }

# ---------- Node ----------
# Node instalado solo para el usuario: no esta en el PATH de una sesion SSH sin perfil.
command -v node >/dev/null || { [ -x "$HOME/.local/node/bin/node" ] && PATH="$HOME/.local/node/bin:$PATH"; }
NODE="$(command -v node || true)"
[ -z "$NODE" ] && { echo "Falta Node.js 22. Instalarlo primero (https://nodejs.org)."; exit 1; }
NV="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NV" -lt 22 ] && { echo "Se requiere Node.js 22 o superior (hay $(node -v))."; exit 1; }
command -v npm >/dev/null || { echo "Falta npm."; exit 1; }
# Solo aviso: sin FFmpeg no se puede convertir H.265 para los equipos que no lo admiten.
command -v ffmpeg >/dev/null || echo "AVISO: falta ffmpeg (sudo apt install ffmpeg). Sin el, los equipos sin H.265 no veran esas camaras."

# ---------- Copia ----------
TS="$(date +%Y%m%d-%H%M%S)"
if [ -d "$DEST" ]; then
  BK="$HOME/omnicontrol-backup-$TS"
  echo "Copia de seguridad: $BK"
  echo "Las grabaciones (server/data/recordings) no se copian: siguen en su lugar."
  # Todo menos las grabaciones (pueden ocupar el disco entero), los respaldos y las copias previas. Si la copia falla se aborta antes de borrar nada.
  mkdir -p "$BK"
  set +e
  tar -C "$DEST" --anchored --exclude=./server/data/recordings --exclude=./server/data/backups \
    --exclude=./server/data/pre-actualizacion -cf - . | tar -C "$BK" -xpf -
  ST=("${PIPESTATUS[@]}")
  set -e
  # tar devuelve 1 si un archivo cambió mientras se leía (servicio en marcha); 2 o más es un fallo real.
  if [ "${ST[0]}" -gt 1 ] || [ "${ST[1]}" -ne 0 ]; then
    echo "Fallo la copia de seguridad en $BK: no se modifico la instalacion."
    exit 1
  fi
  if [ "$SVC" = 1 ] && systemctl is-active --quiet omnicontrol 2>/dev/null; then sudo systemctl stop omnicontrol; fi
  rm -rf "$DEST/server/src" "$DEST/server/node_modules" "$DEST/client/dist"
fi
mkdir -p "$DEST/server" "$DEST/client" "$DEST/deploy"
cp -a "$SRC/server/src" "$SRC/server/package.json" "$SRC/server/package-lock.json" "$DEST/server/"
[ -d "$SRC/server/scripts" ] && cp -a "$SRC/server/scripts" "$DEST/server/"
[ -f "$SRC/server/brand.json" ] && cp "$SRC/server/brand.json" "$DEST/server/"   # paleta y version de la build
cp -a "$SRC/client/dist" "$DEST/client/"
for f in "$SRC"/deploy/*; do
  b="$(basename "$f")"
  if [ "$b" = "mediamtx.yml" ] && [ -f "$DEST/deploy/mediamtx.yml" ]; then
    cp "$f" "$DEST/deploy/mediamtx.yml.nuevo"   # se conserva el configurado
  else
    cp -a "$f" "$DEST/deploy/"
  fi
done
[ -f "$SRC/VERSION" ] && cp "$SRC/VERSION" "$DEST/"
mkdir -p "$DEST/server/data"

# ---------- Dependencias ----------
echo "Instalando dependencias (npm ci --omit=dev)..."
(cd "$DEST/server" && npm ci --omit=dev --no-audit --no-fund)

# ---------- IP LAN en mediamtx.yml (solo si es nuevo) ----------
if [ ! -f "$DEST/deploy/mediamtx.yml.nuevo" ]; then
  IPS="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' | sed 's/.*/"&"/' | paste -sd, -)"
  [ -n "$IPS" ] && sed -i "s/^webrtcAdditionalHosts:.*/webrtcAdditionalHosts: [$IPS]/" "$DEST/deploy/mediamtx.yml"
fi
rm -f "$DEST/deploy/mediamtx.yml.nuevo"
# Grabacion (1.21.0): el yml ya configurado no trae playback/recordPath; se agregan sin tocar el resto.
mkdir -p "$DEST/server/data/recordings"
if ! grep -q '^pathDefaults:' "$DEST/deploy/mediamtx.yml"; then
  sed -i 's/^playback: no/playback: yes\nplaybackAddress: 127.0.0.1:9996/' "$DEST/deploy/mediamtx.yml"
  cat >> "$DEST/deploy/mediamtx.yml" <<REC

# --- Grabacion: cada camara activa la suya por la API (record + retencion). fMP4 en segmentos de 10 min. ---
pathDefaults:
  recordPath: $DEST/server/data/recordings/%path/%Y-%m-%d_%H-%M-%S-%f
  recordFormat: fmp4
  recordPartDuration: 1s
  recordSegmentDuration: 10m
REC
fi
# Retencion por defecto (1.21.1): sin ella MediaMTX borra a las 24 h lo grabado por las camaras con la grabacion apagada.
if ! grep -qE '^[[:space:]]+recordDeleteAfter:' "$DEST/deploy/mediamtx.yml"; then
  sed -i 's/^pathDefaults:[[:space:]]*\(#.*\)\?$/&\n  # 0 = no borrar; cada camara recibe su retencion por la API.\n  recordDeleteAfter: 0s/' "$DEST/deploy/mediamtx.yml"
fi

# ---------- MediaMTX ----------
if [ "$MTX" = 1 ] && [ ! -x "$HOME/.local/bin/mediamtx" ]; then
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
  mkdir -p "$HOME/.local/bin"
  install -m 755 "$T/mediamtx" "$HOME/.local/bin/mediamtx"
  rm -rf "$T"
fi

# ---------- Servicios systemd ----------
if [ "$SVC" = 1 ]; then
  TMPU="$(mktemp -d)"
  sed -e "s#__USER__#$USER#g" -e "s#__DIR__#$DEST#g" -e "s#__NODE__#$NODE#g" "$DEST/deploy/omnicontrol.service" > "$TMPU/omnicontrol.service"
  sed -e "s#/home/server/omnicontrol#$DEST#g" -e "s#/home/server#$HOME#g" -e "s#^User=.*#User=$USER#" "$DEST/deploy/mediamtx.service" > "$TMPU/mediamtx.service"
  # Unidades existentes se respetan (pueden tener variables propias); solo se instalan si faltan.
  if [ ! -f /etc/systemd/system/omnicontrol.service ]; then
    sudo install -m 644 "$TMPU/omnicontrol.service" /etc/systemd/system/omnicontrol.service
  else
    echo "omnicontrol.service ya existe: se conserva."
    # Unidades anteriores a 1.23.0: los puertos 80/443 y el permiso para abrirlos van en un complemento aparte.
    DROPIN=/etc/systemd/system/omnicontrol.service.d/10-puertos.conf
    if [ ! -f "$DROPIN" ] && ! grep -q 'HTTPS_PORT' /etc/systemd/system/omnicontrol.service; then
      printf '%s\n' '[Service]' 'Environment=HTTP_PORT=80' 'Environment=HTTPS_PORT=443' 'Environment=HTTPS_FALLBACK_PORT=3443' \
        'AmbientCapabilities=CAP_NET_BIND_SERVICE' 'CapabilityBoundingSet=CAP_NET_BIND_SERVICE' > "$TMPU/10-puertos.conf"
      sudo install -D -m 644 "$TMPU/10-puertos.conf" "$DROPIN"
      echo "Puertos 80/443 agregados en $DROPIN"
    fi
  fi
  if [ "$MTX" = 1 ] && [ ! -f /etc/systemd/system/mediamtx.service ]; then
    sudo install -m 644 "$TMPU/mediamtx.service" /etc/systemd/system/mediamtx.service
  elif [ "$MTX" = 1 ] && grep -q '^ProtectHome=read-only' /etc/systemd/system/mediamtx.service \
    && ! grep -q '^ReadWritePaths=' /etc/systemd/system/mediamtx.service; then
    # Unidades anteriores a 1.21.0: /home quedaba de solo lectura y no se podia grabar.
    printf '%s\n' '[Service]' "ReadWritePaths=-$DEST/server/data/recordings" > "$TMPU/10-grabaciones.conf"
    sudo install -D -m 644 "$TMPU/10-grabaciones.conf" /etc/systemd/system/mediamtx.service.d/10-grabaciones.conf
    echo "Permiso de grabacion agregado a mediamtx.service"
  fi
  rm -rf "$TMPU"
  sudo systemctl daemon-reload
  if [ "$MTX" = 1 ]; then sudo systemctl enable mediamtx >/dev/null 2>&1; sudo systemctl restart mediamtx; fi
  sudo systemctl enable omnicontrol >/dev/null 2>&1
  rm -f "$DEST/server/data/puertos.json"
  sudo systemctl restart omnicontrol
  sleep 3
  systemctl --no-pager --lines=0 status omnicontrol || true
fi

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
# Puertos que el servidor abrio de verdad (los escribe en data/puertos.json).
PUERTOS="$DEST/server/data/puertos.json"
P_HTTP=""
P_HTTPS=""
if [ "$SVC" = 1 ]; then
  for _ in $(seq 1 30); do [ -f "$PUERTOS" ] && break; sleep 1; done
  if [ -r "$PUERTOS" ]; then
    P_HTTP="$(sed -n 's/.*"http":\([0-9][0-9]*\).*/\1/p' "$PUERTOS")"
    P_HTTPS="$(sed -n 's/.*"https":\([0-9][0-9]*\).*/\1/p' "$PUERTOS")"
  fi
fi
sufijo() { [ "$1" = "$2" ] || printf ':%s' "$1"; }
if [ -n "$P_HTTP" ]; then
  echo "Listo. Consola web: http://${IP:-<ip>}$(sufijo "$P_HTTP" 80)"
else
  echo "Listo. Consola web: http://${IP:-<ip>}:3000"
fi
if [ -n "$P_HTTPS" ]; then
  echo "Direccion segura: https://${IP:-<ip>}$(sufijo "$P_HTTPS" 443)"
  echo "Para confiar en ella, instale en cada puesto la CA: $DEST/server/data/tls/ca.crt (ver deploy/INSTALAR-LINUX.md)"
fi
# Primer ingreso: la cuenta admin entra con la contrasena en blanco y se le pide cambiarla.
echo "Primer ingreso (instalacion nueva): usuario admin con la contrasena en blanco; se pide cambiarla al entrar."
echo "Logs: journalctl -u omnicontrol -f   |   journalctl -u mediamtx -f"
