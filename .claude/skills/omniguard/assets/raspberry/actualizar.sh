#!/usr/bin/env bash
# Actualiza OmniGuard a la __VERSION__ en la Raspberry. Conserva usuarios, licencia y datos; no toca Asterisk ni el sitio web.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
V=__VERSION__
tr -d '\r' < "omnicontrol-linux-$V-__PALETA__.tar.gz.sha256" | sha256sum -c -
[ -d "omnicontrol-$V" ] || tar -xzf "omnicontrol-linux-$V-__PALETA__.tar.gz"
echo
echo "Se va a actualizar OmniGuard $(cat ~/omnicontrol/VERSION) a $V en esta Raspberry."
echo "Se conservan usuarios, licencia y datos. La consola se corta uno o dos minutos."
echo "Para cancelar: Ctrl+C."
echo
echo "Escriba la contrasena del usuario $USER de la Raspberry cuando se la pida."
sudo -v
# Copia coherente de la base (el servicio sigue en marcha), ademas de la copia completa que hace el instalador.
export PATH="$HOME/.local/node/bin:$PATH"
umask 077
AQUI="$PWD"
( cd ~/omnicontrol/server && node -e '
const d = require("better-sqlite3")("data/omnicontrol.db", { readonly: true });
d.backup(process.argv[1]).then(() => console.log("Copia de la base: " + process.argv[1]));' "$AQUI/base-antes-de-$V.db" 2>/dev/null ) \
  || { echo "No se pudo copiar la base: no se modifico nada."; exit 1; }
umask 022
bash "omnicontrol-$V/deploy/instalar-linux.sh"
echo
echo "ACTUALIZACION TERMINADA: $(cat ~/omnicontrol/VERSION). Ya puede cerrar esta ventana."
