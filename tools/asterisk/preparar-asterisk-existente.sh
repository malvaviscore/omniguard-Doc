#!/bin/bash
# OmniGuard - prepara un servidor Asterisk que YA existe (Linux) para usarlo desde OmniGuard en otro equipo.
#
#   sudo bash preparar-asterisk-existente.sh --omniguard 10.9.2.112             solo revisa, no cambia nada
#   sudo bash preparar-asterisk-existente.sh --omniguard 10.9.2.112 --aplicar   aplica (pide confirmacion)
#   sudo bash preparar-asterisk-existente.sh --deshacer                         vuelve a los archivos anteriores
#
# Agrega lo que falta sin reemplazar la configuracion: usuario ARI, HTTP/WSS, transportes PJSIP, contexto [omniguard] y
# extensiones dinamicas (sorcery en memoria). Guarda un respaldo y lo restaura solo si la comprobacion final falla.
# Reinicia Asterisk: se cortan las llamadas en curso.
set -uo pipefail

OG=''; APLICAR=0; DESHACER=0; FORZAR=0; SIN_PREGUNTAR=0
while [ $# -gt 0 ]; do
  case "$1" in
    --omniguard) OG="${2:-}"; shift; [ $# -gt 0 ] && shift ;;
    --aplicar) APLICAR=1; shift ;;
    --deshacer) DESHACER=1; shift ;;
    --forzar) FORZAR=1; shift ;;
    --si) SIN_PREGUNTAR=1; shift ;;
    *) echo "Opcion desconocida: $1" >&2; exit 2 ;;
  esac
done

UNIDADES="${OMNI_UNIDADES:-/etc/systemd/system}"
UNIDAD=omniguard-ari-firewall.service
ESPERA="${OMNI_ESPERA:-180}"

morir() { echo "ERROR: $*" >&2; exit 1; }
rx() { asterisk -rx "$1" 2>/dev/null; }

[ "$(id -u)" -eq 0 ] || morir 'ejecutelo como root (sudo).'
command -v asterisk >/dev/null || morir 'no se encontro Asterisk en este equipo.'
AJUSTES="$(rx 'core show settings')"
CONF="$(sed -n 's/^ *Configuration directory: *//p' <<<"$AJUSTES" | head -1)"
MODULOS="$(sed -n 's/^ *Module directory: *//p' <<<"$AJUSTES" | head -1)"
[ -n "$CONF" ] && [ -d "$CONF" ] || morir 'Asterisk no responde. Inicielo (systemctl start asterisk) y vuelva a probar.'
DATOS="$CONF/omniguard-datos.txt"
DUENO="$(ps -o user= -C asterisk 2>/dev/null | head -1 | tr -d ' ')"
GRUPO="$(id -gn "${DUENO:-root}" 2>/dev/null || echo root)"

# ---------- archivos .conf ----------
valor() { # archivo seccion clave
  [ -f "$1" ] || return 0
  awk -v s="$2" -v k="$3" '
    { l = $0; sub(/\r$/, "", l); sub(/;.*/, "", l) }
    l ~ /^[ \t]*\[/ { t = l; sub(/^[ \t]*\[/, "", t); sub(/\].*/, "", t); en = (t == s); next }
    en { i = index(l, "="); if (!i) next
         a = substr(l, 1, i - 1); b = substr(l, i + 1); sub(/^>/, "", b)
         gsub(/^[ \t]+|[ \t]+$/, "", a); gsub(/^[ \t]+|[ \t]+$/, "", b); if (a == k) v = b }
    END { print v }' "$1"
}
hay_seccion() { [ -f "$1" ] && grep -qE "^[[:space:]]*\[$2\]" "$1"; }
es_si() { case "${1,,}" in yes|true|on|1|y|t) return 0 ;; esac; return 1; }

reemplazar() { # archivo; contenido nuevo por la entrada. Conserva dueno y permisos.
  local t; t="$(mktemp "$1.tmp.XXXXXX")" || return 1
  cat >"$t" || { rm -f "$t"; return 1; }
  if [ -f "$1" ]; then chown --reference="$1" "$t" && chmod --reference="$1" "$t"
  else chown "root:$GRUPO" "$t" && chmod 640 "$t"; fi && mv -f "$t" "$1" || { rm -f "$t"; return 1; }
}
poner() { # archivo seccion clave valor
  { [ -f "$1" ] && cat "$1"; } | awk -v s="$2" -v k="$3" -v v="$4" '
    function linea() { if (!hecho) { print k "=" v; hecho = 1 } }
    { sub(/\r$/, ""); l = $0; sub(/;.*/, "", l) }
    l ~ /^[ \t]*\[/ { if (en) linea(); t = l; sub(/^[ \t]*\[/, "", t); sub(/\].*/, "", t); en = (t == s); print; next }
    en { a = l; if (index(a, "=")) { sub(/=.*/, "", a); gsub(/^[ \t]+|[ \t]+$/, "", a); if (a == k) { linea(); next } } }
    { print }
    END { if (en) linea(); if (!hecho) { print "[" s "]"; linea() } }' | reemplazar "$1"
}
agregar() { # archivo; bloque por la entrada, al final
  { if [ -f "$1" ]; then cat "$1"; echo; fi; echo '; --- OmniGuard: inicio ---'; cat; echo '; --- OmniGuard: fin ---'; } | reemplazar "$1"
}

# ---------- reinicio, respaldo y vuelta atras ----------
reiniciar() {
  if command -v systemctl >/dev/null && systemctl is-active --quiet asterisk; then systemctl restart asterisk
  else rx 'core restart now' >/dev/null; sleep 3; fi
}
restaurar() { # carpeta de respaldo
  local f
  while read -r f; do
    [ -n "$f" ] || continue
    if [ -f "$1/$f" ]; then cp -p "$1/$f" "$CONF/$f"; else rm -f "$CONF/$f"; fi
  done <"$1/lista.txt"
  if [ -f "$1/ufw.txt" ]; then while read -r f; do [ -n "$f" ] && ufw delete $f >/dev/null 2>&1; done <"$1/ufw.txt"; fi
  if [ -f "$1/firewalld.txt" ]; then
    while IFS= read -r f; do [ -n "$f" ] && firewall-cmd --permanent "--remove-${f}" >/dev/null 2>&1; done <"$1/firewalld.txt"
    firewall-cmd --reload >/dev/null 2>&1
  fi
  if [ -f "$1/unidad.txt" ]; then
    systemctl disable --now "$UNIDAD" >/dev/null 2>&1
    rm -f "$UNIDADES/$UNIDAD" "$CONF/omniguard-ari.nft"; systemctl daemon-reload >/dev/null 2>&1
  fi
  mv "$1" "${1/respaldo/deshecho}"
}
confirmar() {
  [ "$SIN_PREGUNTAR" = 1 ] && return 0
  local r; echo; echo "Llamadas en curso: $(rx 'core show channels count' | sed -n 's/ active calls\{0,1\}.*//p' | head -1)"
  read -rp "$1 Escribi SI para continuar: " r; [ "$r" = SI ] || morir 'cancelado, no se cambio nada.'
}

if [ "$DESHACER" = 1 ]; then
  R="$(ls -d "$CONF"/omniguard-respaldo-* 2>/dev/null | tail -1)"
  [ -n "$R" ] || morir 'no hay ningun respaldo de OmniGuard para restaurar.'
  echo "Se restauran los archivos guardados en $R. Se pierden los cambios hechos despues en esos archivos:"
  sed 's/^/  /' "$R/lista.txt"
  confirmar 'Asterisk se reinicia y se cortan las llamadas.'
  restaurar "$R"; reiniciar
  echo 'Listo: Asterisk volvio a la configuracion anterior.'
  exit 0
fi

# ---------- revision (no cambia nada) ----------
[[ "$OG" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || morir 'falta la IP del servidor OmniGuard: --omniguard 10.9.2.112'
PROBLEMAS=(); AVISOS=(); CAMBIOS=()
problema() { PROBLEMAS+=("$*"); }
aviso() { AVISOS+=("$*"); }
cambio() { CAMBIOS+=("$*"); }

VERSION="$(rx 'core show version' | sed -n 's/^Asterisk \([^ ]*\).*/\1/p' | head -1)"
MAYOR="$(sed -E 's/^certified[-\/]?//; s/^([0-9]+).*/\1/' <<<"$VERSION")"
IP="$(ip -4 route get "$OG" 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1)"
[ -n "$IP" ] || problema "este equipo no tiene ruta hacia $OG."
if [[ "$MAYOR" =~ ^[0-9]+$ ]]; then
  [ "$MAYOR" -ge 16 ] || problema "Asterisk $VERSION es muy antiguo (se necesita 16 o superior; probado con 20)."
  [ "$MAYOR" -eq 20 ] || aviso "OmniGuard se probo con Asterisk 20; este es $VERSION."
else aviso 'no se pudo leer la version de Asterisk.'; fi
if [ -e /etc/freepbx.conf ] || [ -e /etc/amportal.conf ] || [ -e "$CONF/freepbx_module_admin.conf" ]; then
  problema 'es un FreePBX/Issabel: genera sus propios archivos y pisaria estos cambios. Este script no lo modifica.'
fi
command -v curl >/dev/null || problema 'falta curl (apt install curl).'

for m in res_ari res_ari_asterisk res_ari_channels res_ari_bridges res_ari_events res_ari_endpoints res_ari_playbacks res_ari_recordings \
  res_stasis app_stasis res_http_websocket res_pjsip res_pjsip_session chan_pjsip res_pjsip_transport_websocket res_srtp; do
  if [ ! -e "$MODULOS/$m.so" ]; then problema "a Asterisk le falta el modulo $m."
  elif [ -f "$CONF/modules.conf" ] && grep -qE "^[[:space:]]*noload[[:space:]]*=>?[[:space:]]*$m(\.so)?[[:space:]]*(;.*)?$" "$CONF/modules.conf"; then
    problema "modules.conf desactiva $m (noload)."
  fi
done
A="$(valor "$CONF/modules.conf" modules autoload)"
if [ -n "$A" ] && ! es_si "$A"; then problema 'modules.conf tiene autoload=no: hay que cargar los modulos a mano.'; fi
if rx 'module show like chan_sip.so' | grep -q Running; then
  problema 'chan_sip (SIP antiguo) esta activo y bloquea el telefono de la app. Si no lo usas: noload=chan_sip.so en modules.conf y reiniciar Asterisk.'
fi

# Extensiones dinamicas
SORCERY=0
if hay_seccion "$CONF/sorcery.conf" res_pjsip; then
  grep -qE '^[[:space:]]*endpoint(/[a-z]+)?[[:space:]]*=>?[[:space:]]*memory' "$CONF/sorcery.conf" ||
    problema 'sorcery.conf ya tiene una seccion [res_pjsip] propia (por ejemplo, base de datos). Hay que unirla a mano.'
else
  SORCERY=1; cambio 'sorcery.conf: OmniGuard podra crear sus extensiones (las de pjsip.conf siguen igual)'
  CHOCAN="$(rx 'pjsip show endpoints' | sed -nE 's/^ *Endpoint: +(2[0-9]{3})([ \/].*)?$/\1/p' | sort -u | xargs)"
  if [ -n "$CHOCAN" ]; then
    if [ "$FORZAR" = 1 ]; then aviso "extensiones que OmniGuard podria pisar: $CHOCAN"
    else problema "ya existen estas extensiones y OmniGuard asigna las suyas desde la 2001: $CHOCAN. Si no chocan, agrega --forzar."; fi
  fi
fi

# HTTP (ARI) y HTTPS (telefono de la app)
WEB="$(rx 'http show status')"
libre() { [ -z "$(ss -H -ln"$1" "sport = :$2" 2>/dev/null)" ]; }
ATADO="$(sed -n 's/^ *Server Enabled and Bound to //p' <<<"$WEB" | head -1 | tr -d ' \r')"
ABRE_ARI=0; P_ARI="${ATADO##*:}"; H_ARI="${ATADO%:*}"; IP_ARI="$IP"
if [ -z "$ATADO" ]; then
  P_ARI="$(valor "$CONF/http.conf" general bindport)"; P_ARI="${P_ARI:-8088}"; ABRE_ARI=1
  libre t "$P_ARI" || problema "otro programa usa el puerto TCP $P_ARI."
else
  case "$H_ARI" in
    127.*|'[::1]') ABRE_ARI=1 ;;
    0.0.0.0|'[::]') ;;
    *) IP_ARI="$H_ARI" ;;
  esac
fi
[ "$ABRE_ARI" = 1 ] && cambio "http.conf: ARI en el puerto $P_ARI, para que OmniGuard ($OG) se conecte"
PREFIJO="$(sed -n 's/^ *Prefix: *//p' <<<"$WEB" | head -1 | tr -d ' \r')"
SEGURO="$(sed -n 's/^ *HTTPS Server Enabled and Bound to //p' <<<"$WEB" | head -1 | tr -d ' \r')"
TLS=0; P_WSS="${SEGURO##*:}"
if [ -z "$SEGURO" ]; then
  TLS=1; P_WSS=8089; cambio 'http.conf: WSS en el puerto 8089, con certificado propio (telefono de la app)'
  libre t 8089 || problema 'otro programa usa el puerto TCP 8089.'
elif [[ "$SEGURO" == 127.* || "$SEGURO" == '[::1]'* ]]; then
  problema "HTTPS de Asterisk solo escucha en este equipo ($SEGURO): cambia tlsbindaddr a 0.0.0.0 en http.conf."
fi

# Usuario ARI
ARI=0; CLAVE=''
if hay_seccion "$CONF/ari.conf" omniguard; then
  CLAVE="$(valor "$CONF/ari.conf" omniguard password)"; F="$(valor "$CONF/ari.conf" omniguard password_format)"
  if [ -z "$CLAVE" ] || { [ -n "$F" ] && [ "$F" != plain ]; } || es_si "$(valor "$CONF/ari.conf" omniguard read_only)"; then
    problema 'ari.conf ya tiene un usuario omniguard que no sirve (sin clave legible o de solo lectura).'
  fi
else ARI=1; cambio 'ari.conf: usuario "omniguard"'; fi
ARI_OFF=0; A="$(valor "$CONF/ari.conf" general enabled)"
if [ -n "$A" ] && ! es_si "$A"; then ARI_OFF=1; cambio 'ari.conf: habilitar ARI'; fi

# Transportes PJSIP
TRANS="$(rx 'pjsip show transports')"
T_UDP="$(awk '$1 == "Transport:" && $2 == "transport-udp" { print $3, $NF }' <<<"$TRANS" | head -1)"
T_WSS="$(awk '$1 == "Transport:" && $2 == "transport-wss" { print $3 }' <<<"$TRANS" | head -1)"
UDP=0; WSS=0
if [ -n "$T_UDP" ]; then
  P_SIP="${T_UDP##*:}"; [ "${T_UDP%% *}" = udp ] || problema 'el transporte "transport-udp" existe pero no es UDP.'
else
  UDP=1; P_SIP=''
  for p in 5060 5070 5080; do if libre u "$p"; then P_SIP=$p; break; fi; done
  [ -n "$P_SIP" ] || problema 'los puertos UDP 5060, 5070 y 5080 estan ocupados.'
  cambio "pjsip.conf: transporte UDP en el puerto $P_SIP"
  [ "${P_SIP:-5060}" = 5060 ] || aviso "el 5060 ya esta en uso: los intercomunicadores de OmniGuard usaran el puerto $P_SIP."
fi
if [ -z "$T_WSS" ]; then WSS=1; cambio 'pjsip.conf: transporte WSS'
elif [ "$T_WSS" != wss ]; then problema 'el transporte "transport-wss" existe pero no es WSS.'; fi

# Plan de marcado
PLAN=0
if rx 'dialplan show omniguard' | grep -q 'Stasis(omniguard'; then :
elif hay_seccion "$CONF/extensions.conf" omniguard; then problema 'extensions.conf ya tiene un contexto [omniguard] distinto.'
else PLAN=1; cambio 'extensions.conf: contexto [omniguard]'; fi

# Firewall
RTP1="$(valor "$CONF/rtp.conf" general rtpstart)"; RTP2="$(valor "$CONF/rtp.conf" general rtpend)"
RTP1="${RTP1:-5000}"; RTP2="${RTP2:-31000}"
FW=ninguno
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q 'Status: active'; then FW=ufw
elif command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then FW=firewalld
elif [ "$ABRE_ARI" = 1 ]; then
  if command -v nft >/dev/null && command -v systemctl >/dev/null; then FW=nft
  else aviso "sin firewall: el puerto $P_ARI (ARI) quedara visible en la red, protegido solo por su contrasena."; fi
fi
case "$FW" in
  ufw|firewalld) cambio "firewall ($FW): $P_ARI/tcp solo desde $OG; $P_WSS/tcp, $P_SIP/udp y $RTP1-$RTP2/udp" ;;
  nft) cambio "firewall: el puerto $P_ARI/tcp solo se acepta desde $OG" ;;
esac

echo "Asterisk $VERSION  |  este equipo: ${IP:-?}  |  OmniGuard: $OG"
if [ ${#AVISOS[@]} -gt 0 ]; then echo; echo 'Avisos:'; printf '  - %s\n' "${AVISOS[@]}"; fi
if [ ${#PROBLEMAS[@]} -gt 0 ]; then
  echo; echo 'NO se puede continuar:'; printf '  - %s\n' "${PROBLEMAS[@]}"
  echo; echo 'No se cambio nada.'; exit 3
fi
echo
if [ ${#CAMBIOS[@]} -eq 0 ]; then echo 'Asterisk ya esta preparado: no falta nada.'
else echo 'Cambios que hacen falta:'; printf '  - %s\n' "${CAMBIOS[@]}"; fi
if [ "$APLICAR" = 0 ]; then
  echo; echo 'Solo se reviso, no se cambio nada. Para aplicarlo, repeti el comando con --aplicar.'; exit 0
fi

# ---------- aplicar ----------
CLAVE_RE='^[A-Za-z0-9!@#%+=._-]{12,64}$'
if [ "$ARI" = 1 ]; then
  while :; do
    CLAVE=''; read -rsp 'Contrasena ARI nueva (12 a 64: letras, numeros y ! @ # % + = . _ -). Enter = generar una: ' CLAVE; echo
    [ -z "$CLAVE" ] && { CLAVE="$(head -c 400 /dev/urandom | LC_ALL=C tr -dc 'A-Za-z0-9' | cut -c1-40)"; break; }
    [[ "$CLAVE" =~ $CLAVE_RE ]] && break
    echo 'No cumple las reglas.'; [ -t 0 ] || morir 'no se cambio nada.'
  done
fi

if [ ${#CAMBIOS[@]} -gt 0 ]; then
  confirmar 'Se modifican los archivos (con respaldo) y Asterisk se reinicia: se cortan las llamadas.'
  R="$CONF/omniguard-respaldo-$(date +%Y%m%d-%H%M%S)"
  mkdir -m 700 "$R" || morir 'no se pudo crear el respaldo; no se cambio nada.'
  printf '%s\n' sorcery.conf http.conf ari.conf pjsip.conf extensions.conf >"$R/lista.txt"
  while read -r f; do
    if [ -f "$CONF/$f" ]; then cp -p "$CONF/$f" "$R/$f" || morir 'fallo el respaldo; no se cambio nada.'; fi
  done <"$R/lista.txt"
  echo "Respaldo: $R"

  aplicar() {
    if [ "$SORCERY" = 1 ]; then
      printf '%s\n' '[res_pjsip]' 'endpoint=memory' 'endpoint=config,pjsip.conf,criteria=type=endpoint' 'auth=memory' \
        'auth=config,pjsip.conf,criteria=type=auth' 'aor=memory' 'aor=config,pjsip.conf,criteria=type=aor' | agregar "$CONF/sorcery.conf" || return 1
    fi
    if [ "$ABRE_ARI" = 1 ]; then
      poner "$CONF/http.conf" general enabled yes && poner "$CONF/http.conf" general bindaddr 0.0.0.0 &&
        poner "$CONF/http.conf" general bindport "$P_ARI" || return 1
    fi
    if [ "$TLS" = 1 ]; then
      mkdir -p "$CONF/keys" || return 1
      if [ ! -f "$CONF/keys/omniguard.crt" ]; then
        openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -keyout "$CONF/keys/omniguard.key" -out "$CONF/keys/omniguard.crt" \
          -subj '/CN=OmniGuard Asterisk' -addext "subjectAltName=IP:$IP,IP:127.0.0.1,DNS:localhost" 2>/dev/null || return 1
        chown "${DUENO:-root}:$GRUPO" "$CONF/keys/omniguard.crt" "$CONF/keys/omniguard.key" && chmod 640 "$CONF/keys/omniguard.key" || return 1
      fi
      poner "$CONF/http.conf" general enabled yes && poner "$CONF/http.conf" general tlsenable yes &&
        poner "$CONF/http.conf" general tlsbindaddr 0.0.0.0:8089 &&
        poner "$CONF/http.conf" general tlscertfile "$CONF/keys/omniguard.crt" &&
        poner "$CONF/http.conf" general tlsprivatekey "$CONF/keys/omniguard.key" || return 1
    fi
    if [ "$ARI" = 1 ] || [ "$ARI_OFF" = 1 ]; then poner "$CONF/ari.conf" general enabled yes || return 1; fi
    if [ "$ARI" = 1 ]; then
      printf '%s\n' '[omniguard]' 'type=user' 'read_only=no' 'password_format=plain' "password=$CLAVE" | agregar "$CONF/ari.conf" || return 1
      chown "root:$GRUPO" "$CONF/ari.conf" && chmod 640 "$CONF/ari.conf" || return 1
    fi
    if [ "$UDP" = 1 ]; then
      printf '%s\n' '[transport-udp]' 'type=transport' 'protocol=udp' "bind=0.0.0.0:$P_SIP" | agregar "$CONF/pjsip.conf" || return 1
    fi
    if [ "$WSS" = 1 ]; then
      printf '%s\n' '[transport-wss]' 'type=transport' 'protocol=wss' 'bind=0.0.0.0' | agregar "$CONF/pjsip.conf" || return 1
    fi
    if [ "$PLAN" = 1 ]; then
      agregar "$CONF/extensions.conf" <<'FIN' || return 1
[omniguard]
exten => _[0-9*#+]!,1,NoOp(OmniGuard -> Stasis ${CALLERID(num)} -> ${EXTEN})
 same => n,Stasis(omniguard,in,${EXTEN})
 same => n,Hangup()
exten => _[*#a-zA-Z].,1,Stasis(omniguard,in,${EXTEN})
 same => n,Hangup()
exten => s,1,Stasis(omniguard,in,s)
 same => n,Hangup()
exten => h,1,Hangup()
exten => i,1,Hangup()
exten => t,1,Hangup()
FIN
    fi
    case "$FW" in
      ufw)
        while read -r regla; do
          # Solo se anotan (para poder deshacer) las reglas que no existian antes.
          salida="$(LC_ALL=C ufw $regla 2>&1)" || return 1
          grep -q 'Rule.* added' <<<"$salida" && echo "$regla" >>"$R/ufw.txt"
        done <<FIN
allow proto tcp from $OG to any port $P_ARI
allow $P_WSS/tcp
allow $P_SIP/udp
allow $RTP1:$RTP2/udp
FIN
        ;;
      firewalld)
        while IFS= read -r regla; do
          firewall-cmd --permanent "--query-$regla" >/dev/null 2>&1 && continue
          firewall-cmd --permanent "--add-$regla" >/dev/null && echo "$regla" >>"$R/firewalld.txt" || return 1
        done <<FIN
rich-rule=rule family="ipv4" source address="$OG" port port="$P_ARI" protocol="tcp" accept
port=$P_WSS/tcp
port=$P_SIP/udp
port=$RTP1-$RTP2/udp
FIN
        firewall-cmd --reload >/dev/null || return 1 ;;
      nft)
        cat >"$CONF/omniguard-ari.nft" <<FIN
add table inet omniguard_ari
delete table inet omniguard_ari
table inet omniguard_ari {
  chain entrada {
    type filter hook input priority -10; policy accept;
    iif "lo" accept
    ip saddr $OG tcp dport $P_ARI accept
    tcp dport $P_ARI drop
  }
}
FIN
        cat >"$UNIDADES/$UNIDAD" <<FIN
[Unit]
Description=OmniGuard: el puerto ARI de Asterisk solo desde el servidor OmniGuard
Before=asterisk.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=$(command -v nft) -f $CONF/omniguard-ari.nft
ExecStop=$(command -v nft) delete table inet omniguard_ari

[Install]
WantedBy=multi-user.target
FIN
        echo si >"$R/unidad.txt"
        systemctl daemon-reload && systemctl enable --now "$UNIDAD" >/dev/null 2>&1 || return 1 ;;
    esac
  }
  volver() { echo "ERROR: $1" >&2; echo 'Se restaura la configuracion anterior...' >&2; restaurar "$R"; reiniciar; echo 'Asterisk quedo como estaba.' >&2; exit 4; }
  aplicar || volver 'no se pudieron aplicar los cambios.'
  echo 'Reiniciando Asterisk (puede tardar unos minutos)...'
  reiniciar || volver 'Asterisk no se pudo reiniciar.'
else
  volver() { echo "ERROR: $1" >&2; exit 4; }
fi

# ---------- comprobar ----------
BASE="http://$([ "$IP_ARI" = "$IP" ] && echo 127.0.0.1 || echo "$IP_ARI"):$P_ARI$PREFIJO/ari"
ari() { # metodo ruta [cuerpo]: imprime el codigo HTTP (la clave va por la entrada, no en los parametros)
  local c="${CLAVE//\\/\\\\}"; c="${c//\"/\\\"}"
  printf 'user = "omniguard:%s"\n' "$c" |
    curl -s -K - -m 5 -o /dev/null -w '%{http_code}' -X "$1" ${3:+-H 'Content-Type: application/json' -d "$3"} "$BASE$2"
}
FIN_ESPERA=$((SECONDS + ESPERA)); C=000
while :; do
  C="$(ari GET /asterisk/info)"; case "$C" in 200|401) break ;; esac
  [ "$SECONDS" -lt "$FIN_ESPERA" ] || break
  sleep 2
done
[ "$C" = 200 ] || volver "ARI no respondio bien (codigo $C)."
PRUEBA=/asterisk/config/dynamic/res_pjsip/auth/omniguard-prueba
C="$(ari PUT $PRUEBA '{"fields":[{"attribute":"auth_type","value":"userpass"},{"attribute":"username","value":"prueba"},{"attribute":"password","value":"prueba"}]}')"
[ "$C" = 200 ] || volver "Asterisk no deja crear extensiones por ARI (codigo $C)."
ari DELETE $PRUEBA >/dev/null
TRANS="$(rx 'pjsip show transports')"
grep -q 'transport-udp' <<<"$TRANS" && grep -q 'transport-wss' <<<"$TRANS" || volver 'no se cargaron los transportes PJSIP.'
rx 'dialplan show omniguard' | grep -q 'Stasis(omniguard' || volver 'no se cargo el contexto [omniguard].'

( umask 077; cat >"$DATOS" <<FIN
Direccion ARI:   http://$IP_ARI:$P_ARI$PREFIJO
Usuario ARI:     omniguard
Contrasena ARI:  $CLAVE
Servidor SIP:    $IP
Puerto SIP:      $P_SIP (UDP)
Puerto WSS:      $P_WSS
FIN
)
echo; echo 'LISTO: Asterisk esta preparado y comprobado.'; echo
grep -v '^Contrasena' "$DATOS"
echo "Contrasena ARI:  guardada en $DATOS (para verla: sudo cat $DATOS)"
echo; echo 'Ahora ejecuta en el Windows de OmniGuard, como administrador, conectar-omniguard-asterisk.ps1.'
