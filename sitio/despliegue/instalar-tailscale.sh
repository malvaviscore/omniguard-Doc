#!/usr/bin/env bash
# Acceso remoto privado a la bandeja de solicitudes (puerto 8081) con Tailscale. No publica nada en internet.
#   sudo bash despliegue/instalar-tailscale.sh
# El cortafuegos deja pasar por Tailscale solo la bandeja: ni la consola ni las cámaras. SSH es aparte y opcional.
# Se puede ejecutar de nuevo: retoma donde quedó.
# Para quitarlo: sudo tailscale down && sudo systemctl disable --now tailscaled
set -euo pipefail

PUERTO=8081
NOMBRE=omniguard
REPO=https://pkgs.tailscale.com/stable/debian
HUELLA=2596A99EAAB33821893C0A79458CA832957F5868
SITIO=/opt/omniguard-sitio
REGLAS="${REGLAS:-/etc/nftables.conf}"
ORIGEN="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
parar() { echo; echo "SE DETUVO: $1" >&2; exit 1; }
bandeja() { curl -s -m 8 -o /dev/null -w '%{http_code}' "http://$1:$PUERTO/" || true; }

[ "$(id -u)" -eq 0 ] || parar "ejecute con sudo: sudo bash $0"
. /etc/os-release
[ "${ID:-}" = debian ] && [ -n "${VERSION_CODENAME:-}" ] || parar "este instalador es para Debian."
[ -f "$SITIO/servidor/bandeja.js" ] || parar "la página web no está instalada en $SITIO."

cat <<INFO

Se va a instalar Tailscale para atender la bandeja de solicitudes desde fuera de la red local.
  - Se descarga del repositorio oficial de Tailscale (unos 33 MB).
  - Por Tailscale solo se podrá entrar a la bandeja (puerto $PUERTO), con su contraseña de siempre.
  - La página web se reinicia unos segundos.
Para cancelar: Ctrl+C.

INFO

# ---------- Cortafuegos: antes de que exista la conexión ----------
# >>> reglas
if ! grep -q 'iifname "tailscale0"' "$REGLAS"; then
  [ "$(grep -cE '^[[:space:]]*ip saddr != @red counter drop$' "$REGLAS")" = 1 ] || parar "el cortafuegos no es el esperado; no se cambió nada."
  cp -p "$REGLAS" "$REGLAS.antes-tailscale"
  sed -i -E '/^[[:space:]]*ip saddr != @red counter drop$/i\
\t\t# Tailscale (acceso remoto privado): solo la bandeja de solicitudes\
\t\tiifname "tailscale0" tcp dport '"$PUERTO"' accept\
\t\tiifname "tailscale0" counter drop' "$REGLAS"
  nft -c -f "$REGLAS" || { cp -p "$REGLAS.antes-tailscale" "$REGLAS"; parar "el cortafuegos no aceptó el cambio; se dejó como estaba."; }
fi
# Se agregan en vivo, sin recargar todo: una recarga borraría las reglas de otros servicios.
ACTIVAS="$(nft -a list chain inet omniguard entrada)"
if [[ "$ACTIVAS" != *'iifname "tailscale0"'* ]]; then
  MANGO="$(printf '%s\n' "$ACTIVAS" | sed -nE 's/^[[:space:]]*ip saddr != @red .*drop # handle ([0-9]+)$/\1/p')"
  [[ "$MANGO" =~ ^[0-9]+$ ]] || parar "no encontré dónde agregar la regla en el cortafuegos activo."
  nft -f - <<VIVO
insert rule inet omniguard entrada position $MANGO iifname "tailscale0" tcp dport $PUERTO accept
insert rule inet omniguard entrada position $MANGO iifname "tailscale0" counter drop
VIVO
fi
# <<< reglas
echo "== Cortafuegos listo"

# ---------- Tailscale ----------
if ! command -v tailscale >/dev/null; then
  echo "== Instalando Tailscale (puede tardar un par de minutos)"
  T="$(mktemp -d)"
  trap 'rm -rf "$T"' EXIT
  curl -fsS -m 30 "$REPO/$VERSION_CODENAME.noarmor.gpg" -o "$T/tailscale.gpg"
  HUELLAS="$(gpg --homedir "$T" --batch --with-colons --show-keys "$T/tailscale.gpg" 2>/dev/null | awk -F: '$1=="pub"{p=1} $1=="fpr"&&p{print $10; p=0}')"
  [ "$HUELLAS" = "$HUELLA" ] || parar "la firma del repositorio de Tailscale no es la esperada."
  install -D -m 644 "$T/tailscale.gpg" /etc/apt/keyrings/tailscale.gpg
  echo "deb [signed-by=/etc/apt/keyrings/tailscale.gpg] $REPO $VERSION_CODENAME main" > /etc/apt/sources.list.d/tailscale.list
  # De ese repositorio solo se acepta el paquete tailscale.
  printf '%s\n' 'Package: *' 'Pin: origin pkgs.tailscale.com' 'Pin-Priority: -10' '' 'Package: tailscale' 'Pin: origin pkgs.tailscale.com' 'Pin-Priority: 500' > /etc/apt/preferences.d/tailscale
  apt-get update -qq -o Dir::Etc::sourcelist=/etc/apt/sources.list.d/tailscale.list -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends tailscale >/dev/null
fi
tailscale version | head -1
systemctl enable -q --now tailscaled

# ---------- Bandeja ----------
if ! cmp -s "$ORIGEN/servidor/bandeja.js" "$SITIO/servidor/bandeja.js"; then
  ANTERIOR="$(mktemp)"
  cp "$SITIO/servidor/bandeja.js" "$ANTERIOR"
  install -m 644 -o root -g root "$ORIGEN/servidor/bandeja.js" "$SITIO/servidor/bandeja.js"
  systemctl restart omniguard-sitio
  for _ in $(seq 20); do [ "$(bandeja 127.0.0.1)" = 200 ] && break; sleep 1; done
  if [ "$(bandeja 127.0.0.1)" != 200 ]; then
    install -m 644 -o root -g root "$ANTERIOR" "$SITIO/servidor/bandeja.js"
    systemctl restart omniguard-sitio
    parar "la bandeja no respondió con el cambio; se dejó la versión anterior."
  fi
  rm -f "$ANTERIOR"
fi
echo "== Bandeja lista"

# ---------- Autorización ----------
# El cortafuegos lo lleva OmniGuard (netfilter-mode=off) y el DNS del equipo no se toca.
echo
echo "Si aparece un enlace, ábralo en su navegador, ingrese con su cuenta de Tailscale y presione Connect."
echo "Deje esta ventana abierta hasta que diga LISTO."
# Tailscale SSH se activa aparte (sudo tailscale set --ssh): si ya estaba, se conserva.
PREFS="$(tailscale debug prefs 2>/dev/null || true)"
SSH=false; [[ "$PREFS" =~ \"RunSSH\":\ *true ]] && SSH=true
tailscale up --reset --netfilter-mode=off --accept-dns=false --accept-routes=false --ssh="$SSH" --hostname="$NOMBRE" --timeout=15m \
  || parar "el equipo no quedó autorizado. Repita este mismo comando para obtener otro enlace."

IP="$(tailscale ip -4)"
[ "$(bandeja "$IP")" = 200 ] || parar "Tailscale quedó conectado, pero la bandeja no responde en $IP."

# ---------- Enlace de los avisos por correo ----------
# Archivo aparte: manda sobre 30-avisos.conf y se conserva si se reinstala n8n.
ENLACE=/etc/systemd/system/omniguard-sitio.service.d/40-enlace-bandeja.conf
if ! grep -qxF "Environment=BANDEJA_URL=http://$IP:$PUERTO" "$ENLACE" 2>/dev/null; then
  printf '%s\n' '[Service]' "Environment=BANDEJA_URL=http://$IP:$PUERTO" | install -D -m 644 /dev/stdin "$ENLACE"
  systemctl daemon-reload
  systemctl restart omniguard-sitio
  for _ in $(seq 20); do [ "$(bandeja "$IP")" = 200 ] && break; sleep 1; done
  if [ "$(bandeja "$IP")" != 200 ]; then
    rm -f "$ENLACE"
    systemctl daemon-reload
    systemctl restart omniguard-sitio
    parar "la bandeja no respondió con el enlace nuevo; se dejó el anterior."
  fi
  echo "== Los avisos por correo ahora enlazan a http://$IP:$PUERTO"
fi

echo
echo "LISTO. Con Tailscale activo en su celular o notebook, abra:"
echo "  http://$IP:$PUERTO"
systemctl is-active omnicontrol mediamtx asterisk nftables omniguard-sitio omniguard-tunel omniguard-n8n omniguard-cloudflare tailscaled | tr '\n' ' ' || true
echo
echo "Ya puede cerrar esta ventana."
