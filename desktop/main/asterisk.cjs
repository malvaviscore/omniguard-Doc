'use strict';
// Cambio de la contraseña ARI del Asterisk de este equipo (distro de WSL del usuario) y preparación de intercomunicadores.
// Sin Electron al cargar: todo lo externo se inyecta (probado desde server/test/asterisk-desktop.test.js).
// La clave viaja por la entrada estándar (el contenido de ari.conf va en base64 dentro del script), nunca por argv,
// variables de entorno, archivos de Windows ni mensajes.
//
// Respaldos en la distro (con dueño y permisos de ari.conf):
//   ari.conf.omniguard-bak           el archivo anterior a la operación en curso.
//   ari.conf.omniguard-bak.anterior  si al empezar había un respaldo de una operación interrumpida, se aparta aquí (no se pisa).
// «confirmar» (guardado correcto en OmniGuard) borra ambos, así no queda una clave vieja para restaurar.
//
// Con Asterisk apagado no se toca nada ni se lo arranca: un Asterisk iniciado desde aquí moriría al apagarse la distro.
const os = require('node:os');
const net = require('node:net');
const dgram = require('node:dgram');
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { normalizeOrigin } = require('./serverUrl.cjs');

const DISTRO = 'OmniGuard-Asterisk';
const ARI_CONF = '/etc/asterisk/ari.conf';
const ARI_PRUEBA = 'http://127.0.0.1:8088/ari/asterisk/info'; // 127.0.0.1: con «localhost» se agota el tiempo
const USUARIO = 'omniguard';
const CLAVE_RE = /^[A-Za-z0-9!@#%+=._-]{12,64}$/;
const MSG_CLAVE = 'La contraseña debe tener de 12 a 64 caracteres: letras, números y ! @ # % + = . _ -';
const MSG_NO_LOCAL = 'Esto solo se puede hacer en la PC donde está el servidor de OmniGuard.';
const ESPERA_ARRANQUE_MS = 180000;
const MSG_ARRANCANDO =
  'Asterisk todavía está arrancando (no respondió en 3 minutos): no se cambió nada. Espere un momento y vuelva a intentar.';
const MSG_APAGADO =
  'Asterisk está apagado en este equipo: no se cambió nada. Inicie sesión de nuevo en Windows o use «Preparar intercomunicadores» (lo inicia) y vuelva a intentar.';

// ---------- ari.conf (puro) ----------

/** Devuelve la línea con los comentarios en blanco (misma longitud) y si queda un bloque ;-- --; abierto. */
function enmascarar(linea, enBloque) {
  const c = linea.split('');
  const blanco = (desde, hasta) => {
    for (let k = desde; k < hasta && k < c.length; k++) c[k] = ' ';
  };
  let i = 0;
  if (linea.startsWith('\uFEFF')) blanco(0, (i = 1));
  else if (linea.startsWith('\u00ef\u00bb\u00bf')) blanco(0, (i = 3));
  while (i < linea.length) {
    if (enBloque) {
      if (linea.startsWith('--;', i)) {
        blanco(i, i + 3);
        i += 3;
        enBloque = false;
      } else blanco(i, ++i);
    } else if (linea[i] === '\\' && linea[i + 1] === ';') {
      i += 2;
    } else if (linea[i] === ';') {
      if (linea.startsWith(';--', i) && linea[i + 3] !== '-') {
        blanco(i, i + 3);
        i += 3;
        enBloque = true;
      } else {
        blanco(i, linea.length);
        break;
      }
    } else i++;
  }
  return { codigo: c.join(''), enBloque };
}

const CLAVE_VALOR = /^(\s*([A-Za-z_]+)\s*=>?)(.*)$/;

/** Reemplaza el valor de una línea `clave=valor` conservando espacios y comentario. */
function ponerValor(linea, codigo, prefijo, valor) {
  const resto = codigo.slice(prefijo.length);
  const actual = resto.trim();
  const inicio = actual ? prefijo.length + resto.indexOf(actual) : prefijo.length;
  return linea.slice(0, inicio) + valor + linea.slice(inicio + actual.length);
}

/**
 * Cambia solo la clave del usuario `omniguard` en el texto de ari.conf. Conserva lo demás (comentarios, otros usuarios y
 * fin de línea); fuerza password_format=plain si estaba cifrada; agrega lo que falte y crea la sección si no existe.
 */
function cambiarClaveAriConf(texto, clave) {
  if (!CLAVE_RE.test(clave)) throw new Error(MSG_CLAVE);
  const eol = texto.includes('\r\n') ? '\r\n' : '\n';
  const partes = texto.split(/(\r?\n)/);
  const lineas = [];
  for (let i = 0; i < partes.length; i += 2) lineas.push({ t: partes[i], fin: partes[i + 1] ?? '' });

  let enBloque = false;
  let seccion = null;
  let hayClave = false;
  let hayTipo = false;
  let ancla = -1; // última línea de la sección tras la que se puede insertar
  let primera = -1; // primera aparición de [omniguard]
  let apariciones = 0;
  lineas.forEach((l, i) => {
    const m = enmascarar(l.t, enBloque);
    enBloque = m.enBloque;
    const cab = /^\s*\[([^\]]+)\]\s*(\(.*\))?\s*$/.exec(m.codigo);
    if (cab) {
      seccion = cab[1].trim() === USUARIO && !String(cab[2] ?? '').includes('!') ? USUARIO : null;
      if (seccion) {
        apariciones++;
        if (primera < 0) primera = i;
        if (apariciones === 1 && !enBloque) ancla = i;
      }
      return;
    }
    if (seccion !== USUARIO) return;
    if (apariciones === 1 && !enBloque && m.codigo.trim()) ancla = i;
    const kv = CLAVE_VALOR.exec(m.codigo);
    if (!kv) return;
    const nombre = kv[2].toLowerCase();
    if (nombre === 'password') {
      l.t = ponerValor(l.t, m.codigo, kv[1], clave);
      hayClave = true;
    } else if (nombre === 'password_format' && kv[3].trim().toLowerCase() !== 'plain') {
      l.t = ponerValor(l.t, m.codigo, kv[1], 'plain');
    } else if (nombre === 'type') hayTipo = true;
  });

  if (primera < 0) {
    let base = lineas.map((l) => l.t + l.fin).join('');
    if (base && !base.endsWith('\n')) base += eol;
    if (base) base += eol;
    return base + [`[${USUARIO}]`, 'type=user', 'read_only=no', 'password_format=plain', `password=${clave}`].join(eol) + eol;
  }
  const nuevas = [...(hayTipo ? [] : ['type=user']), ...(hayClave ? [] : [`password=${clave}`])];
  if (nuevas.length) {
    const en = ancla >= 0 ? ancla : primera;
    const conFin = lineas[en].fin !== '';
    if (!conFin) lineas[en].fin = eol;
    lineas.splice(en + 1, 0, ...nuevas.map((t, k) => ({ t, fin: conFin || k < nuevas.length - 1 ? eol : '' })));
  }
  return lineas.map((l) => l.t + l.fin).join('');
}

// ---------- Scripts para la distro (bash por stdin, entre llaves para que se lea entero antes de ejecutar) ----------

const b64 = (texto) => Buffer.from(texto, 'latin1').toString('base64');
const envolver = (lineas) => `{\n${lineas.join('\n')}\nexit 0\n}\n`;
const RECARGAR = "asterisk -rx 'module reload res_ari.so' </dev/null >/dev/null 2>&1 || exit 22";

function crearScripts(ruta = ARI_CONF) {
  const cabecera = ['set -eu', 'umask 077', `f='${ruta}'`, 'b="$f.omniguard-bak"', 'a="$b.anterior"'];
  const temporal = (contenido) => [
    't="$(mktemp "$f.tmp.XXXXXX")"',
    'trap \'rm -f "$t" "$t.b"\' EXIT',
    'base64 -d > "$t" <<\'OMNI_FIN\'',
    b64(contenido),
    'OMNI_FIN',
    'chown --reference="$f" "$t"',
    'chmod --reference="$f" "$t"',
  ];
  return {
    // Salida: ari.conf en base64. 20: no existe; 21: Asterisk apagado (se espera unos segundos por si recién arranca).
    leer: () =>
      envolver([
        ...cabecera,
        '[ -f "$f" ] || exit 20',
        'n=0',
        'until pidof asterisk </dev/null >/dev/null 2>&1; do n=$((n+1)); if [ "$n" -ge 5 ]; then exit 21; fi; sleep 1; done',
        'base64 -w0 "$f"',
      ]),
    escribir: (contenido) =>
      envolver([
        ...cabecera,
        ...temporal(contenido),
        'if [ -e "$b" ] && [ ! -e "$a" ]; then mv -f "$b" "$a"; fi',
        'cp -p "$f" "$t.b"',
        'mv -f "$t.b" "$b"',
        'mv -f "$t" "$f"',
        RECARGAR,
      ]),
    // El respaldo solo se borra si es idéntico a lo restaurado (uno de otra operación no se pierde).
    restaurar: (contenido) =>
      envolver([...cabecera, ...temporal(contenido), 'mv -f "$t" "$f"', 'if [ -e "$b" ] && cmp -s "$b" "$f"; then rm -f "$b"; fi', RECARGAR]),
    confirmar: () => envolver([...cabecera, 'rm -f "$b" "$a"']),
  };
}

// ---------- Equipo ----------

/** ¿La URL del servidor configurado apunta a este mismo equipo? */
function esServidorLocal(serverUrl, interfaces = os.networkInterfaces(), hostname = os.hostname()) {
  const origen = normalizeOrigin(serverUrl);
  if (!origen) return false;
  const host = new URL(origen).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  if (host === String(hostname).toLowerCase()) return true;
  return Object.values(interfaces).some((l) => (l ?? []).some((i) => String(i.address).toLowerCase().split('%')[0] === host));
}

const VIRTUAL_NOMBRE = /vmware|vmnet|virtualbox|vbox|vethernet|hyper-v|wsl|loopback|tailscale|zerotier|vpn|\btap\b|\btun\b/i;
const VIRTUAL_MAC = /^(00:50:56|00:0c:29|00:05:69|08:00:27|0a:00:27|00:15:5d)/i;
const rango = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);

/** IPv4 LAN propuesta: la de la ruta de salida, salvo que sea de un adaptador virtual. */
function elegirIpLan(salida, interfaces = os.networkInterfaces()) {
  const fisicas = [];
  for (const [nombre, lista] of Object.entries(interfaces)) {
    if (VIRTUAL_NOMBRE.test(nombre)) continue;
    for (const i of lista ?? []) {
      if ((i.family !== 'IPv4' && i.family !== 4) || i.internal || i.address.startsWith('169.254.') || VIRTUAL_MAC.test(i.mac ?? '')) continue;
      fisicas.push(i.address);
    }
  }
  if (fisicas.includes(salida)) return salida;
  return fisicas.sort((a, b) => rango(a) - rango(b))[0] ?? '';
}

/** IP local de la ruta de salida (connect de UDP: no envía nada). */
function ipDeSalida() {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    let listo = false;
    const fin = (ip) => {
      if (listo) return;
      listo = true;
      clearTimeout(reloj);
      try {
        s.close();
      } catch {
        /* ya cerrado */
      }
      resolve(ip);
    };
    const reloj = setTimeout(() => fin(''), 2000);
    s.on('error', () => fin(''));
    s.connect(53, '8.8.8.8', (err) => fin(err ? '' : s.address().address));
  });
}

// Comando fijo (sin comillas dobles); la ruta y la IP llegan por variables de entorno ya validadas.
const PS_ELEVAR = [
  "$ErrorActionPreference='Stop'",
  'try { $q=[char]34',
  "$a='-NoProfile -ExecutionPolicy Bypass -File ' + $q + $env:OMNI_PS1 + $q + ' -Accion ConfigurarTelefonia -Modo existente -HostPublico ' + $env:OMNI_HOST",
  "$p=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $a -Verb RunAs -Wait -PassThru -WindowStyle Hidden",
  'if ($null -eq $p.ExitCode) { exit 1224 }; exit $p.ExitCode', // sin código no se da por bueno
  '} catch { $c=(New-Object ComponentModel.Win32Exception 1223).Message',
  '$e=$_.Exception; while ($e) { if ($e.NativeErrorCode -eq 1223 -or $e.Message.Contains($c)) { exit 1223 }; $e=$e.InnerException }',
  'exit 1 }',
].join('; ');

const RESULTADO_PREPARAR = {
  0: 'Listo: firewall abierto, tarea de inicio creada y telefonía configurada.',
  6: 'La cuenta con permisos de administrador no es la de su sesión de Windows: no se configuró. Inicie sesión con una cuenta administradora.',
  7: 'No se pudo preparar la telefonía. Pruebe de nuevo o use el instalador de OmniGuard.',
  10: 'Falta reiniciar Windows para terminar de preparar la telefonía.',
  1224: 'Windows no informó el resultado. Revise la conexión con «Probar conexión».',
  1223: 'Se canceló el pedido de permiso de Windows: no se cambió nada.',
};

// ---------- Servicio ----------

function crearAsterisk({
  readConfig,
  spawn = childProcess.spawn,
  fetch: pedir = globalThis.fetch,
  interfaces = () => os.networkInterfaces(),
  hostname = () => os.hostname(),
  salida = ipDeSalida,
  platform = process.platform,
  systemRoot = process.env.SystemRoot || 'C:\\Windows',
  isPackaged = false,
  resourcesPath = process.resourcesPath,
  existsSync = fs.existsSync,
  esperar = (ms) => new Promise((r) => setTimeout(r, ms)),
  ahora = Date.now,
  plazoMs = 30000,
}) {
  const scripts = crearScripts();
  const wsl = path.win32.join(systemRoot, 'System32', 'wsl.exe');
  let pendiente = null; // ari.conf anterior del último cambio sin confirmar (solo en memoria)
  let cola = Promise.resolve();

  /** Las operaciones van de a una. */
  const enFila = (fn) => {
    const r = cola.then(fn);
    cola = r.catch(() => {});
    return r;
  };

  const local = () => esServidorLocal(readConfig().serverUrl, interfaces(), hostname());

  /** Ejecuta un proceso sin shell; -> { codigo, salida (Buffer) }. codigo -1: no arrancó o venció el plazo. */
  function ejecutar(exe, args, { entrada, env, plazo = plazoMs } = {}) {
    return new Promise((resolve) => {
      const trozos = [];
      let listo = false;
      let reloj = null;
      const fin = (codigo) => {
        if (listo) return;
        listo = true;
        clearTimeout(reloj);
        resolve({ codigo, salida: Buffer.concat(trozos) });
      };
      let hijo;
      try {
        hijo = spawn(exe, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
      } catch {
        return fin(-1);
      }
      reloj = setTimeout(() => {
        fin(-1);
        hijo.kill();
      }, plazo);
      hijo.stdout.on('data', (d) => trozos.push(Buffer.from(d)));
      hijo.stderr.on('data', () => {});
      hijo.on('error', () => fin(-1));
      hijo.on('close', (c) => fin(c ?? -1));
      hijo.stdin.on('error', () => {});
      hijo.stdin.end(entrada ?? '');
    });
  }

  const enDistro = (script) => ejecutar(wsl, ['-d', DISTRO, '-u', 'root', '-e', 'bash', '-s'], { entrada: script, env: { WSL_UTF8: '1' } });

  async function existeDistro() {
    const r = await ejecutar(wsl, ['-l', '-q'], { env: { WSL_UTF8: '1' } });
    if (r.codigo !== 0) return false;
    const texto = r.salida.toString(r.salida.includes(0) ? 'utf16le' : 'utf8');
    return texto.split(/\r?\n/).some((l) => l.replace(/[\0\uFEFF]/g, '').trim() === DISTRO);
  }

  /** Mientras carga módulos, Asterisk existe pero rechaza la conexión: se espera cualquier respuesta HTTP. */
  async function arrancado() {
    const fin = ahora() + ESPERA_ARRANQUE_MS;
    for (;;) {
      try {
        await pedir(ARI_PRUEBA, { headers: {}, signal: AbortSignal.timeout(3000), redirect: 'manual' });
        return true;
      } catch {
        if (ahora() >= fin) return false;
        await esperar(2000);
      }
    }
  }

  async function probar(clave) {
    const auth = `Basic ${Buffer.from(`${USUARIO}:${clave}`).toString('base64')}`;
    for (let i = 0; i < 6; i++) {
      if (i) await esperar(500);
      try {
        const r = await pedir(ARI_PRUEBA, { headers: { Authorization: auth }, signal: AbortSignal.timeout(3000), redirect: 'error' });
        if (r.status === 200) return true;
      } catch {
        /* se reintenta */
      }
    }
    return false;
  }

  /** Vuelve a poner el archivo anterior y recarga. -> texto para agregar al mensaje de error. */
  async function volverAtras(original) {
    const r = await enDistro(scripts.restaurar(original));
    if (r.codigo === 0) return 'Se restauró la contraseña anterior.';
    if (r.codigo === 22) return 'Se restauró el archivo anterior, pero Asterisk no pudo recargarlo.';
    return 'No se pudo restaurar automáticamente: la copia anterior quedó en la distribución (ari.conf.omniguard-bak).';
  }

  async function estado() {
    const base = { soportado: platform === 'win32', local: false, existe: false, ip: '', puedePreparar: false };
    if (!base.soportado || !local()) return base;
    const [existe, ip] = await Promise.all([existeDistro(), salida().then((s) => elegirIpLan(s, interfaces()))]);
    return { ...base, local: true, existe, ip, puedePreparar: isPackaged };
  }

  /** Comprobaciones comunes; devuelve el error como resultado o null. */
  const impedimento = () => (platform !== 'win32' ? { ok: false, message: 'Solo disponible en Windows.' } : !local() ? { ok: false, message: MSG_NO_LOCAL } : null);

  function cambiarClave(datos) {
    const clave = datos?.clave;
    if (typeof clave !== 'string' || !CLAVE_RE.test(clave)) return Promise.resolve({ ok: false, message: MSG_CLAVE });
    return enFila(async () => {
      const no = impedimento();
      if (no) return no;
      if (!(await existeDistro())) return { ok: false, message: `No está la distribución ${DISTRO} en este equipo.` };
      const leido = await enDistro(scripts.leer());
      if (leido.codigo === 21) return { ok: false, message: MSG_APAGADO };
      if (leido.codigo === 20) return { ok: false, message: 'No se encontró ari.conf en la distribución de Asterisk.' };
      const original = leido.codigo === 0 ? Buffer.from(leido.salida.toString('ascii').trim(), 'base64').toString('latin1') : '';
      if (!original) return { ok: false, message: 'No se pudo leer la configuración de Asterisk. No se cambió nada.' };
      if (!(await arrancado())) return { ok: false, message: MSG_ARRANCANDO };
      pendiente = null;
      const escrito = await enDistro(scripts.escribir(cambiarClaveAriConf(original, clave)));
      let fallo = '';
      if (escrito.codigo === 22) fallo = 'Asterisk no pudo recargar la configuración.';
      else if (escrito.codigo !== 0) fallo = 'No se pudo escribir la configuración de Asterisk.';
      else if (!(await probar(clave))) fallo = 'Asterisk no aceptó la contraseña nueva.';
      if (fallo) return { ok: false, message: `${fallo} ${await volverAtras(original)}` };
      pendiente = original;
      return { ok: true };
    });
  }

  function deshacer() {
    return enFila(async () => {
      const no = impedimento();
      if (no) return no;
      if (pendiente === null) return { ok: false, message: 'No hay un cambio pendiente para deshacer.' };
      const r = await enDistro(scripts.restaurar(pendiente));
      if (r.codigo !== 0 && r.codigo !== 22) return { ok: false, message: 'No se pudo restaurar la contraseña anterior de Asterisk.' };
      pendiente = null;
      return r.codigo === 0 ? { ok: true } : { ok: false, message: 'Se restauró el archivo anterior, pero Asterisk no pudo recargarlo.' };
    });
  }

  function confirmar() {
    return enFila(async () => {
      const no = impedimento();
      if (no) return no;
      pendiente = null; // ya está guardada en OmniGuard: no se puede volver atrás aunque falle el borrado
      const r = await enDistro(scripts.confirmar());
      return r.codigo === 0 ? { ok: true } : { ok: false, message: 'No se pudo borrar la copia de respaldo en la distribución.' };
    });
  }

  function preparar(datos) {
    const host = datos?.host;
    if (typeof host !== 'string' || !net.isIPv4(host)) return Promise.resolve({ ok: false, codigo: null, message: 'La IP del servidor no es válida (por ejemplo, 192.168.1.10).' });
    return enFila(async () => {
      const no = impedimento();
      if (no) return { ...no, codigo: null };
      const script = path.win32.join(resourcesPath ?? '', 'server', 'omnicontrol-servidor.ps1');
      if (!isPackaged || !existsSync(script)) return { ok: false, codigo: null, message: 'No disponible en esta instalación (falta el script del servidor).' };
      const ps = path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      const { codigo } = await ejecutar(ps, ['-NoProfile', '-NonInteractive', '-Command', PS_ELEVAR], { env: { OMNI_PS1: script, OMNI_HOST: host }, plazo: 600000 });
      return { ok: codigo === 0, codigo, message: RESULTADO_PREPARAR[codigo] ?? RESULTADO_PREPARAR[7] };
    });
  }

  return { estado, cambiarClave, deshacer, confirmar, preparar };
}

/** Puentes IPC (window.omni.asterisk). Solo se aceptan llamadas de la propia app. */
function registerAsteriskIpc(ipcMain, { appOrigin, ...deps }) {
  const api = crearAsterisk(deps);
  for (const nombre of ['estado', 'cambiarClave', 'deshacer', 'confirmar', 'preparar']) {
    ipcMain.handle(`asterisk:${nombre}`, async (e, datos) => {
      if (!String(e.senderFrame?.url ?? '').startsWith(`${appOrigin}/`)) throw new Error('Origen no permitido.');
      try {
        return await api[nombre](datos);
      } catch {
        throw new Error('No se pudo completar la operación con Asterisk.'); // sin detalles: podrían incluir datos sensibles
      }
    });
  }
}

module.exports = { CLAVE_RE, cambiarClaveAriConf, crearScripts, esServidorLocal, elegirIpLan, crearAsterisk, registerAsteriskIpc };
