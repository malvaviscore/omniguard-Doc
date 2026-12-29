'use strict';
const { app, BrowserWindow, protocol, ipcMain, safeStorage, shell, Menu, session, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { registerNfcIpc } = require('./nfc.cjs');
const { registerPrintIpc } = require('./printPdf.cjs');
const { registerAsteriskIpc } = require('./asterisk.cjs');
const { normalizeOrigin, serverCandidates, probeErrorMessage } = require('./serverUrl.cjs');

// Permite aislar los datos de usuario (pruebas): OMNICONTROL_USER_DATA=<carpeta>
// Sin esa variable se conserva la carpeta de datos historica (%APPDATA%\OmniControl): Electron la derivaria de
// productName ("OmniGuard") y las instalaciones existentes perderian la URL del servidor y la sesion guardadas.
if (process.env.OMNICONTROL_USER_DATA) app.setPath('userData', process.env.OMNICONTROL_USER_DATA);
else app.setPath('userData', path.join(app.getPath('appData'), 'OmniControl'));

// Identidad de los avisos de Windows: el mismo appId que usa el instalador (package.json > build.appId).
app.setAppUserModelId('com.omnicontrol.desktop');

const APP_ORIGIN = 'app://omnicontrol';
const RENDERER_DIR = path.join(__dirname, '..', 'dist-renderer');
const isDev = !app.isPackaged;

// El esquema app:// debe registrarse antes de que la app esté lista.
// `secure: true`: sin esto la página no es contexto seguro y navigator.mediaDevices no existe
// (el softphone no detecta micrófono). Verificado: las conexiones http/ws al servidor siguen funcionando.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

// ---------- Configuración persistente ----------
const configFile = () => path.join(app.getPath('userData'), 'config.json');
const tokenFile = () => path.join(app.getPath('userData'), 'token.bin');

// Configuración por defecto de la instalación (modo "Servidor + Cliente"): el instalador escribe
// <instalación>\resources\default-config.json con la URL del servidor local. Solo se usa si el
// usuario aún no tiene su propia config (config.json en userData); no se sobrescribe nunca.
function readDefaultConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(process.resourcesPath, 'default-config.json'), 'utf8'));
    return { serverUrl: typeof c.serverUrl === 'string' ? c.serverUrl : '', mediaUrl: typeof c.mediaUrl === 'string' ? c.mediaUrl : '' };
  } catch {
    return { serverUrl: '', mediaUrl: '' };
  }
}

function readConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(configFile(), 'utf8'));
    const own = { serverUrl: typeof c.serverUrl === 'string' ? c.serverUrl : '', mediaUrl: typeof c.mediaUrl === 'string' ? c.mediaUrl : '' };
    return own.serverUrl ? own : readDefaultConfig();
  } catch {
    return readDefaultConfig();
  }
}

// ---------- Telefonía (softphone WebRTC) ----------
// El Asterisk usa un certificado autofirmado: se acepta SOLO si el hostname coincide exactamente con el host configurado y la
// huella SHA-256 del certificado es la que informó el servidor (pinning). Cualquier otro caso usa la verificación por defecto.
const sipTrustFile = () => path.join(app.getPath('userData'), 'sip-trust.json');
let sipPin = null; // { host, port, fingerprint } en memoria (la huella no se guarda en disco)

const HOST_RE = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;
const normFp = (v) => String(v ?? '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();

/** Host:puerto del WSS que la CSP debe permitir (el último confirmado por sip:trust). */
function readSipHost() {
  try {
    const c = JSON.parse(fs.readFileSync(sipTrustFile(), 'utf8'));
    const port = Number(c.port);
    if (typeof c.host === 'string' && HOST_RE.test(c.host) && Number.isInteger(port) && port > 0 && port < 65536) return { host: c.host.toLowerCase(), port };
  } catch {
    /* sin configuración */
  }
  return null;
}

function certMatchesPin(request) {
  if (!sipPin || String(request.hostname).toLowerCase() !== sipPin.host) return false;
  try {
    const fp = normFp(new crypto.X509Certificate(request.certificate.data).fingerprint256);
    return fp.length === 64 && fp === sipPin.fingerprint;
  } catch {
    return false;
  }
}

// ---------- CSP ----------
function buildCsp() {
  const cfg = readConfig();
  const connect = new Set(["'self'"]);
  const server = normalizeOrigin(cfg.serverUrl);
  if (server) {
    const u = new URL(server);
    connect.add(server);
    connect.add(`${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}`);
    // MediaMTX (WebRTC/WHEP) por defecto en el mismo host, puerto 8889
    connect.add(`http://${u.hostname.includes(':') ? `[${u.hostname}]` : u.hostname}:8889`);
    connect.add(`https://${u.hostname.includes(':') ? `[${u.hostname}]` : u.hostname}:8889`);
  }
  const media = normalizeOrigin(cfg.mediaUrl);
  if (media) connect.add(media);
  // WSS del Asterisk (softphone): solo el host y puerto confirmados por el servidor.
  const sip = readSipHost();
  if (sip) connect.add(`wss://${sip.host.includes(':') ? `[${sip.host}]` : sip.host}:${sip.port}`);
  // Reproduccion de grabaciones: <video src="<servidor>/api/video/playback/<ticket>"> (el ticket va en la URL; un <video> no envia Bearer).
  const mediaSrc = ["'self'", 'blob:', 'mediastream:', ...(server ? [server] : [])].join(' ');
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:", // data: = Rajdhani embebida en el documento de impresión de credenciales (iframe oculto)
    `media-src ${mediaSrc}`,
    `connect-src ${[...connect].join(' ')}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; ');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function registerAppProtocol() {
  protocol.handle('app', async (request) => {
    const url = new URL(request.url);
    const headers = { 'Content-Security-Policy': buildCsp(), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };
    if (url.hostname !== 'omnicontrol') return new Response('Not found', { status: 404, headers });
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(RENDERER_DIR, rel));
    if (file !== RENDERER_DIR && !file.startsWith(RENDERER_DIR + path.sep)) return new Response('Forbidden', { status: 403, headers });
    try {
      const data = await fs.promises.readFile(file);
      return new Response(data, { status: 200, headers: { ...headers, 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' } });
    } catch {
      return new Response('Not found', { status: 404, headers });
    }
  });
}

// ---------- IPC ----------
function registerIpc() {
  ipcMain.handle('config:get', () => ({ ...readConfig(), hostname: os.hostname() }));

  ipcMain.handle('config:set', (_e, cfg) => {
    const serverUrl = normalizeOrigin(cfg?.serverUrl);
    if (!serverUrl) throw new Error('URL del servidor inválida (http:// o https://).');
    const mediaRaw = String(cfg?.mediaUrl ?? '').trim();
    const mediaUrl = mediaRaw ? normalizeOrigin(mediaRaw) : '';
    if (mediaRaw && !mediaUrl) throw new Error('URL de video inválida (http:// o https://).');
    const prev = readConfig();
    fs.writeFileSync(configFile(), JSON.stringify({ serverUrl, mediaUrl }, null, 2));
    // Si cambió el servidor, el token anterior no sirve.
    if (prev.serverUrl !== serverUrl) fs.rmSync(tokenFile(), { force: true });
    return { serverUrl, mediaUrl };
  });

  // Prueba de conexión desde el proceso principal (la CSP del renderer aún no conoce el servidor). Usa la red de
  // Chromium (net.fetch), que confía en los mismos certificados del equipo que la ventana. -> { ok, message, url }
  ipcMain.handle('server:probe', async (_e, rawUrl) => {
    const candidates = serverCandidates(rawUrl);
    if (!candidates.length) return { ok: false, message: 'Dirección inválida (nombre, IP, http:// o https://).' };
    let failure = null;
    for (const origin of candidates) {
      try {
        const res = await net.fetch(`${origin}/api/auth/me`, { signal: AbortSignal.timeout(6000), redirect: 'error', credentials: 'omit' });
        let body = null;
        try {
          body = await res.json();
        } catch {
          /* no JSON */
        }
        if (body && (body.error === 'UNAUTHENTICATED' || body.user)) return { ok: true, message: `Servidor OmniGuard alcanzado en ${origin}.`, url: origin };
        failure = { ok: false, message: `El servidor respondió (HTTP ${res.status}) pero no parece ser OmniGuard.` };
      } catch (e) {
        failure = { ok: false, message: probeErrorMessage(e) };
      }
    }
    return failure;
  });

  ipcMain.handle('token:get', () => {
    try {
      if (!safeStorage.isEncryptionAvailable() || !fs.existsSync(tokenFile())) return null;
      return safeStorage.decryptString(fs.readFileSync(tokenFile()));
    } catch {
      return null;
    }
  });
  ipcMain.handle('token:set', (_e, token) => {
    if (typeof token !== 'string' || !token || token.length > 512) throw new Error('Token inválido.');
    if (!safeStorage.isEncryptionAvailable()) return { persisted: false };
    fs.writeFileSync(tokenFile(), safeStorage.encryptString(token));
    return { persisted: true };
  });
  ipcMain.handle('token:clear', () => {
    fs.rmSync(tokenFile(), { force: true });
    return true;
  });

  ipcMain.handle('shell:openExternal', async (_e, url) => {
    let u;
    try {
      u = new URL(String(url));
    } catch {
      return false;
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false; // solo enlaces web (nunca file:, ms-*:, etc.)
    await shell.openExternal(u.toString());
    return true;
  });

  // Softphone: el renderer informa el host/puerto del WSS y la huella del certificado que le dio el servidor.
  // Devuelve { ok, reload }: reload = true si la CSP ahora permite un WSS nuevo (la ventana debe recargarse una vez).
  ipcMain.handle('sip:trust', (_e, p) => {
    const host = String(p?.host ?? '').trim().toLowerCase();
    const port = Number(p?.port);
    const fingerprint = normFp(p?.fingerprint);
    if (!HOST_RE.test(host) || !Number.isInteger(port) || port < 1 || port > 65535 || fingerprint.length !== 64) {
      sipPin = null;
      return { ok: false, reload: false };
    }
    sipPin = { host, port, fingerprint };
    const prev = readSipHost();
    if (prev && prev.host === host && prev.port === port) return { ok: true, reload: false };
    fs.writeFileSync(sipTrustFile(), JSON.stringify({ host, port }));
    return { ok: true, reload: true };
  });

  // Al pulsar un aviso del sistema: trae la ventana al frente.
  ipcMain.handle('window:focus', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!w) return false;
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
    return true;
  });

  // Lectores PC/SC (grabación de tarjetas DESFire): relevo transparente de APDU, sin claves.
  registerNfcIpc(ipcMain);

  // PDF de credenciales (ventana oculta + diálogo para guardar).
  registerPrintIpc(ipcMain, APP_ORIGIN);

  // Contraseña ARI del Asterisk de este equipo y preparación de intercomunicadores.
  registerAsteriskIpc(ipcMain, { appOrigin: APP_ORIGIN, readConfig, isPackaged: app.isPackaged, resourcesPath: process.resourcesPath });
}

// ---------- Ventana ----------
function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#050505',
    title: 'OmniGuard',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  // Bloquear navegación fuera de la app y ventanas nuevas.
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`${APP_ORIGIN}/`)) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  win.loadURL(`${APP_ORIGIN}/index.html`);
  return win;
}

function buildMenu() {
  const template = [
    { label: 'Archivo', submenu: [{ role: 'quit', label: 'Salir' }] },
    {
      label: 'Ver',
      submenu: [
        { role: 'togglefullscreen', label: 'Pantalla completa' },
        { role: 'resetZoom', label: 'Zoom normal' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' },
        ...(isDev ? [{ type: 'separator' }, { role: 'reload', label: 'Recargar' }, { role: 'toggleDevTools', label: 'Herramientas de desarrollo' }] : []),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w) {
      if (w.isMinimized()) w.restore();
      w.focus();
    }
  });
  app.whenReady().then(() => {
    // Permisos del navegador: pantalla completa (video), y micrófono (solo audio, softphone) y avisos solo desde la propia app.
    const fromApp = (url) => typeof url === 'string' && url.startsWith(`${APP_ORIGIN}/`);
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb, details) => {
      if (permission === 'fullscreen') return cb(true);
      if (permission === 'notifications') return cb(fromApp(details?.requestingUrl));
      if (permission === 'media') {
        const types = details?.mediaTypes ?? [];
        return cb(fromApp(details?.requestingUrl) && types.includes('audio') && !types.includes('video'));
      }
      return cb(false);
    });
    session.defaultSession.setPermissionCheckHandler((_wc, permission, origin, details) => {
      if (permission === 'fullscreen') return true;
      if (permission === 'notifications') return fromApp(`${String(details?.requestingUrl ?? origin).replace(/\/+$/, '')}/`);
      if (permission === 'media') return fromApp(details?.requestingUrl ?? origin) && details?.mediaType !== 'video';
      return false;
    });
    // Certificado del Asterisk: solo el fijado (host exacto + huella SHA-256); el resto, verificación por defecto (-3).
    session.defaultSession.setCertificateVerifyProc((request, callback) => callback(certMatchesPin(request) ? 0 : -3));
    registerAppProtocol();
    registerIpc();
    buildMenu();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
  app.on('window-all-closed', () => app.quit());
}
