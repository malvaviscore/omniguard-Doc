#!/usr/bin/env bash
# Instala Podman desde Debian. No crea servicios, no abre puertos y no toca OmniGuard.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Use sudo"; exit 1; }
trap 'echo "NO SE PUDO PREPARAR PODMAN. No se cambio nada de OmniGuard."' ERR
export DEBIAN_FRONTEND=noninteractive
reglas() { nft -s list chain inet omniguard entrada; nft list tables; } # sin contadores ni listas dinamicas
antes="$(reglas | sha256sum)"
echo "Descargando e instalando Podman (unos 34 MB)..."
apt-get -o DPkg::Lock::Timeout=300 update -qq
apt-get -o DPkg::Lock::Timeout=300 install -y -qq --no-install-recommends podman uidmap >/tmp/podman-instalar.log 2>&1 || { tail -5 /tmp/podman-instalar.log; false; }
# Debian activa estas unidades por su cuenta; aqui no hacen falta.
for u in podman.socket podman.service podman-auto-update.timer podman-restart.service podman-clean-transient.service; do systemctl disable --now "$u" >/dev/null 2>&1 || true; done
systemctl --global disable podman.socket podman-auto-update.timer podman-restart.service >/dev/null 2>&1 || true
podman --version
[ "$antes" = "$(reglas | sha256sum)" ] && echo "Cortafuegos sin cambios." || echo "AVISO: el cortafuegos cambio."
systemctl is-active omnicontrol mediamtx asterisk nftables omniguard-sitio omniguard-tunel | tr '\n' ' '; echo
echo "PODMAN LISTO. Ya puede cerrar esta ventana."
