#!/bin/bash
# Refuerzo de la Raspberry: actualizaciones, Node, SSH solo con llave y cortafuegos.
# Uso: sudo bash reforzar-raspberry.sh        Sigue solo aunque se corte la red. Registro: /var/log/omniguard-seguridad.log
# SSH y cortafuegos se revierten solos si en 5 minutos no se confirma el acceso (archivo /home/server/seguridad/confirmado).
set -u
AQUI="$(cd "$(dirname "$0")" && pwd)"
LOG=/var/log/omniguard-seguridad.log
NODE=v22.24.0
TAR="node-$NODE-linux-arm64.tar.xz"
SUMA=2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152
CONFIRMA=/home/server/seguridad/confirmado
[ "$(id -u)" = 0 ] || { echo "Ejecute con sudo."; exit 1; }

if [ "${1:-}" != --interno ]; then
  R="/root/omniguard-seguridad-$(date +%Y%m%d-%H%M%S)"
  install -d -m 700 "$R"
  install -m 600 "$AQUI/nftables.conf" "$AQUI/10-omniguard.conf" "$R/"
  install -m 700 "$AQUI/reforzar-raspberry.sh" "$R/"
  rm -f "$CONFIRMA"; : > "$LOG"; chmod 644 "$LOG"
  systemd-run --quiet --collect --unit=omniguard-seguridad bash "$R/reforzar-raspberry.sh" --interno || exit 1
  sed '/^FIN/q' < <(tail -n +1 -f "$LOG")
  exit 0
fi

exec >>"$LOG" 2>&1
paso() { echo; echo "== $(date +%H:%M:%S) $*"; }
fin() { echo "FIN: $*"; exit 0; }
sano() { # consola y página web responden
  local i
  for i in $(seq 1 40); do
    [ "$(curl -sk -o /dev/null -m 3 -w '%{http_code}' https://127.0.0.1/api/auth/me)" = 401 ] &&
      [ "$(curl -s -o /dev/null -m 3 -w '%{http_code}' http://127.0.0.1:3842/salud)" = 200 ] && return 0
    sleep 2
  done
  return 1
}
sano || fin "OmniGuard no respondía antes de empezar; no se cambió nada."
RED="$(ip -4 route show scope link proto kernel | awk '$1 ~ "/" {print $1}' | sort -u | paste -sd, | sed 's/,/, /g')"
[ -n "$RED" ] || fin "No se detectó la red local; no se cambió nada."
[ -s /home/server/.ssh/authorized_keys ] || fin "No hay llave SSH; no se cambió nada."

paso "1/5 Actualizaciones del sistema"
export DEBIAN_FRONTEND=noninteractive
APT="apt-get -y -q -o DPkg::Lock::Timeout=120 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold"
ERR=""
if apt-get -q update >/dev/null && $APT upgrade >"$AQUI/apt.log" 2>&1 && $APT install unattended-upgrades >>"$AQUI/apt.log" 2>&1; then
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
  echo "Listo. Pendientes: $(apt-get -s upgrade | grep -c ^Inst). Actualizaciones de seguridad automáticas activadas."
else
  ERR="$ERR actualizaciones"; echo "ERROR en las actualizaciones:"; tail -5 "$AQUI/apt.log"
fi

paso "2/5 Node $NODE"
T="$(mktemp -d /var/tmp/node.XXXXXX)"
if curl -fsS -m 300 --retry 3 -o "$T/$TAR" "https://nodejs.org/dist/$NODE/$TAR" && echo "$SUMA  $T/$TAR" | sha256sum -c --quiet; then
  N="/opt/node-$NODE"; H=/home/server/.local; A="$(readlink /usr/local/bin/node)"; V="$("$H/node/bin/node" -v)"
  rm -rf "$N"; install -d "$N"; tar -xJf "$T/$TAR" -C "$N" --strip-components=1 --no-same-owner
  rm -rf "$H/node.nuevo"; cp -a "$N" "$H/node.nuevo"; chown -R server:server "$H/node.nuevo"
  if (cd /home/server/omnicontrol/server && runuser -u server -- "$H/node.nuevo/bin/node" -e "new (require('better-sqlite3'))(':memory:').exec('select 1')"); then
    rm -rf "$H/node-$V"; mv "$H/node" "$H/node-$V"; mv "$H/node.nuevo" "$H/node"; ln -sfn "$N/bin/node" /usr/local/bin/node
    systemctl restart omnicontrol omniguard-sitio
    if sano; then echo "Listo: $("$H/node/bin/node" -v). El anterior queda en $H/node-$V"
    else
      ERR="$ERR Node"; echo "ERROR: OmniGuard no respondió con el Node nuevo; se vuelve al anterior."
      rm -rf "$H/node"; mv "$H/node-$V" "$H/node"; ln -sfn "$A" /usr/local/bin/node; systemctl restart omnicontrol omniguard-sitio
    fi
  else ERR="$ERR Node"; rm -rf "$H/node.nuevo"; echo "ERROR: la base de datos no carga con el Node nuevo; no se cambió."; fi
else ERR="$ERR Node"; echo "ERROR: descarga incompleta o alterada; no se cambió."; fi
rm -rf "$T"

SSHC=/etc/ssh/sshd_config.d/10-omniguard.conf
cp -a /etc/nftables.conf "$AQUI/nftables.conf.anterior"
ANTES="$(systemctl is-enabled nftables 2>/dev/null)"
revertir() {
  rm -f "$SSHC"; systemctl reload ssh
  nft delete table inet omniguard 2>/dev/null
  cp -a "$AQUI/nftables.conf.anterior" /etc/nftables.conf
  [ "$ANTES" = enabled ] || systemctl disable --quiet nftables
}
paso "3/5 SSH solo con llave"
install -m 644 "$AQUI/10-omniguard.conf" "$SSHC"
if sshd -t; then systemctl reload ssh; echo "Listo."; else revertir; fin "Configuración SSH inválida; se revirtió.$ERR"; fi

paso "4/5 Cortafuegos (red: $RED)"
sed "s#@@RED@@#$RED#" "$AQUI/nftables.conf" > "$AQUI/nft.final"
if nft -c -f "$AQUI/nft.final"; then
  install -m 755 "$AQUI/nft.final" /etc/nftables.conf
  nft -f /etc/nftables.conf && systemctl enable --quiet nftables && echo "Activo."
else revertir; fin "Reglas inválidas; se revirtió SSH y cortafuegos.$ERR"; fi

paso "5/5 Esperando confirmación de acceso (hasta 5 minutos)"
for i in $(seq 1 150); do [ -e "$CONFIRMA" ] && break; sleep 2; done
if [ ! -e "$CONFIRMA" ]; then revertir; fin "Nadie confirmó el acceso: SSH y cortafuegos volvieron a como estaban.$ERR"; fi
echo "Acceso confirmado."
[ -z "$ERR" ] || fin "Terminó con errores en:$ERR. No se reinicia."
shutdown -r +1 "Reinicio tras las actualizaciones de seguridad" 2>/dev/null
fin "Todo listo. La Raspberry se reinicia en 1 minuto."
