#!/bin/bash
# Arranque de Asterisk en primer plano (lo usa WSL / servicio de OmniGuard).
mkdir -p /var/run/asterisk /var/log/asterisk /var/spool/asterisk/recording
chown asterisk:asterisk /var/run/asterisk /var/spool/asterisk/recording
candado="${OMNI_CANDADO:-/var/run/omniguard-asterisk.lock}"
# Una copia mas nueva la reemplaza mientras espera.
trap 'exit 0' TERM

# Termina las copias anteriores de este script (solo bash ejecutandolo: nunca asterisk, ni este proceso ni su padre).
exec 9>"$candado"
flock 9
for d in /proc/[0-9]*; do
  pid="${d#/proc/}"
  [ "$pid" = "$$" ] || [ "$pid" = "$PPID" ] && continue
  args=()
  { mapfile -d '' -t args < "$d/cmdline"; } 2>/dev/null
  a0="${args[0]:-}"
  a1="${args[1]:-}"
  if [ "${a0##*/}" = bash ] && [ "${a1##*/}" = omniguard-asterisk.sh ]; then kill "$pid" 2>/dev/null; fi
done
exec 9>&-

# Si ya hay un Asterisk en marcha (lo arranco otra tarea o servicio) no se duplica: se espera a que termine.
while :; do
  while pidof asterisk >/dev/null 2>&1; do sleep 5; done
  # Con el candado, ninguna copia nueva puede confundir este proceso con uno en espera justo al pasar a ser asterisk.
  exec 9>"$candado"
  flock 9
  pidof asterisk >/dev/null 2>&1 || exec asterisk -f -U asterisk -G asterisk 9>&-
  exec 9>&-
done
