#!/usr/bin/env bash
# Publica la version nueva del sitio y vuelve atras si algo no responde.
set -uo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
D=/opt/omniguard-sitio
R="$DIR/respaldo-$(date +%Y%m%d-%H%M%S).tar"
[ "$(id -u)" -eq 0 ] || { echo "Use sudo"; exit 1; }
probar() { for i in $(seq 1 15); do [ "$(curl -s -m 4 -o /dev/null -w '%{http_code}' "http://127.0.0.1:3842$1")" = 200 ] && return 0; sleep 1; done; return 1; }
tar -C "$D" -cf "$R" . || { echo "No se pudo respaldar. No se cambio nada."; exit 1; }
if bash "$DIR/sitio/despliegue/instalar-sitio.sh" >"$DIR/instalar.log" 2>&1 && probar /demo && probar / && probar /licencia; then
  echo "SITIO PUBLICADO. Ya puede cerrar esta ventana."
else
  echo "Algo fallo: vuelvo a la version anterior."
  tail -5 "$DIR/instalar.log"
  rm -rf /opt/omniguard-sitio/servidor /opt/omniguard-sitio/plantillas /opt/omniguard-sitio/publico
  tar -C "$D" -xf "$R" && systemctl restart omniguard-sitio
  probar / && echo "VERSION ANTERIOR RESTAURADA"
  exit 1
fi
