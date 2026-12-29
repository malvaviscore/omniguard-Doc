#!/usr/bin/env bash
# Instala o actualiza el sitio en /opt/omniguard-sitio. Se puede repetir: conserva datos, empresa.json y capturas.
set -euo pipefail

ORIGEN="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESTINO=/opt/omniguard-sitio
DATOS=/var/lib/omniguard-sitio
USUARIO=omniguard-sitio

[ "$(id -u)" -eq 0 ] || { echo "Ejecute con sudo: sudo bash $0" >&2; exit 1; }
NODE="$(command -v node || true)"
[ -n "$NODE" ] || { echo "Falta Node.js 22 o superior." >&2; exit 1; }
[ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -ge 22 ] || { echo "Se necesita Node.js 22 o superior." >&2; exit 1; }
case "$NODE" in /home/*|/root/*) echo "Node está en una carpeta personal ($NODE): instálelo para todo el sistema." >&2; exit 1 ;; esac
[ "$ORIGEN" != "$DESTINO" ] || { echo "Ejecute el instalador desde la copia nueva, no desde $DESTINO." >&2; exit 1; }

id "$USUARIO" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir "$DATOS" --shell /usr/sbin/nologin "$USUARIO"

install -d -m 755 "$DESTINO" "$DESTINO/publico/img/capturas"
rm -rf "$DESTINO/servidor" "$DESTINO/plantillas" "$DESTINO/publico/css" "$DESTINO/publico/js" "$DESTINO/publico/fuentes"
cp -R "$ORIGEN/servidor" "$ORIGEN/plantillas" "$ORIGEN/package.json" "$ORIGEN/LEEME.md" "$DESTINO/"
cp -R "$ORIGEN/publico/." "$DESTINO/publico/"
[ -f "$DESTINO/empresa.json" ] || cp "$ORIGEN/empresa.json" "$DESTINO/empresa.json"
chown -R root:root "$DESTINO"
chmod -R u=rwX,go=rX "$DESTINO"

install -d -m 700 -o "$USUARIO" -g "$USUARIO" "$DATOS"

sed "s|^ExecStart=/usr/bin/node |ExecStart=$NODE |" "$ORIGEN/despliegue/omniguard-sitio.service" > /etc/systemd/system/omniguard-sitio.service
systemctl daemon-reload
systemctl enable omniguard-sitio
systemctl restart omniguard-sitio

echo "Sitio instalado. Web: puerto 3842. Bandeja (solo red local): puerto 8081."
echo "Cree la contraseña de la bandeja:"
echo "  sudo -u $USUARIO env SITIO_DATOS=$DATOS $NODE $DESTINO/servidor/clave.js"
