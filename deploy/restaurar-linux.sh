#!/usr/bin/env bash
# Restaurar un respaldo de OmniGuard en Linux: detiene el servicio, restaura y lo vuelve a arrancar.
#
#   bash deploy/restaurar-linux.sh <archivo.ogbak|copia.db> [--dir ~/omnicontrol] [--port 3000] [--si]
#
# La contrasena del respaldo se pide por consola (o variable OMNIGUARD_BACKUP_PASSWORD).
set -euo pipefail

DEST="$HOME/omnicontrol"
PORT=3000
ARCHIVO=""
EXTRA=()
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DEST="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --si) EXTRA+=("--si"); shift ;;
    -*) echo "Opcion desconocida: $1"; exit 1 ;;
    *) ARCHIVO="$1"; shift ;;
  esac
done
[ -z "$ARCHIVO" ] && { echo "Uso: bash restaurar-linux.sh <archivo.ogbak|copia.db> [--dir <instalacion>] [--port N] [--si]"; exit 1; }
[ -f "$ARCHIVO" ] || { echo "No existe el archivo $ARCHIVO"; exit 1; }
ARCHIVO="$(realpath "$ARCHIVO")"
CLI="$DEST/server/src/cli/restaurar.js"
[ -f "$CLI" ] || { echo "No se encontro $CLI (indicar la instalacion con --dir)"; exit 1; }
NODE="$(command -v node || true)"
[ -z "$NODE" ] && { echo "Falta Node.js."; exit 1; }

SVC=0
if command -v systemctl >/dev/null && systemctl cat omnicontrol >/dev/null 2>&1; then
  SVC=1
  ENTORNO="$(systemctl show omnicontrol -p Environment --value 2>/dev/null || true)"
  for v in $ENTORNO; do
    case "$v" in
      DB_FILE=*) export DB_FILE="${v#DB_FILE=}" ;;
      PORT=*) PORT="${v#PORT=}" ;;
      SESSION_SECRET=*) echo "AVISO: el servicio define SESSION_SECRET y tiene prioridad sobre el .secret restaurado." ;;
    esac
  done
fi

arrancar() {
  if [ "$SVC" = 1 ]; then sudo systemctl start omnicontrol && echo "Servicio omnicontrol arrancado."; fi
}
if [ "$SVC" = 1 ]; then
  trap arrancar EXIT
  sudo systemctl stop omnicontrol
fi

ARGS=("$ARCHIVO" --port "$PORT")
[ -z "${DB_FILE:-}" ] && ARGS+=(--data-dir "$DEST/server/data")
"$NODE" "$CLI" "${ARGS[@]}" ${EXTRA[@]+"${EXTRA[@]}"}
echo "Si el respaldo trae certificados (1.23.0 o posterior), los puestos siguen confiando en la misma CA;"
echo "si no, revise la direccion segura (https) y la CA en la pagina Seguridad."
