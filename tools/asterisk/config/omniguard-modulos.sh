#!/bin/bash
# Agrega a modules.conf las lineas noload de la plantilla que falten y, solo si cambio algo, reinicia Asterisk.
#   omniguard-modulos.sh PLANTILLA [DESTINO]
# Salida: 0 correcto, 1 no se pudo actualizar, 2 actualizado pero no se pudo reiniciar Asterisk.
set -u
plantilla="${1:-}"
destino="${2:-/etc/asterisk/modules.conf}"
[ -f "$plantilla" ] && [ -f "$destino" ] || { echo "No se encontro modules.conf." >&2; exit 1; }

nuevo="$(mktemp "$destino.tmp.XXXXXX")" || exit 1
trap 'rm -f "$nuevo"' EXIT

# awk: 0 hay lineas nuevas, 3 no falta nada.
awk '
  function limpia(l) { sub(/\r$/, "", l); sub(/;.*/, "", l); return l }
  function modulo(l) {
    if (l !~ /^[ \t]*noload[ \t]*=/) return ""
    sub(/^[ \t]*noload[ \t]*=>?[ \t]*/, "", l); sub(/[ \t]+$/, "", l); return l
  }
  NR == FNR { m = modulo(limpia($0)); if (m != "") quiero[++q] = m; next }
  {
    lin[++n] = $0
    if ($0 ~ /\r$/) cr = "\r"
    l = limpia($0)
    if (l ~ /^[ \t]*\[/) { dentro = (l ~ /^[ \t]*\[modules\]/); if (dentro) fin = n; next }
    if (dentro && l !~ /^[ \t]*$/) { fin = n; m = modulo(l); if (m != "") hay[m] = 1 }
  }
  END {
    for (i = 1; i <= q; i++) if (!(quiero[i] in hay)) { falta[++f] = "noload=" quiero[i]; hay[quiero[i]] = 1 }
    if (!f) exit 3
    for (i = 1; i <= n; i++) {
      print lin[i]
      if (i == fin) for (j = 1; j <= f; j++) print falta[j] cr
    }
    if (!fin) { print "[modules]" cr; for (j = 1; j <= f; j++) print falta[j] cr }
  }
' "$plantilla" "$destino" > "$nuevo"
r=$?
[ "$r" -eq 3 ] && exit 0
[ "$r" -eq 0 ] || exit 1

# Un solo respaldo: el del archivo anterior al primer cambio.
[ -e "$destino.omniguard-bak" ] || cp -p "$destino" "$destino.omniguard-bak" || exit 1
chown --reference="$destino" "$nuevo" || exit 1
chmod --reference="$destino" "$nuevo" || exit 1
mv -f "$nuevo" "$destino" || exit 1
echo "modules.conf actualizado."

if pidof asterisk >/dev/null 2>&1; then
  asterisk -rx 'core restart now' >/dev/null 2>&1 || exit 2
  echo "Asterisk reiniciado."
fi
exit 0
