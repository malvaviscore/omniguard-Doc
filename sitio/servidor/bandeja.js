// Bandeja privada de solicitudes, en otro puerto: solo red local o Tailscale, sin túneles públicos, con contraseña.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { RAIZ, configurar } from './config.js';
import { CABECERAS, Limite, cortar, endurecer, enviar, escapar as h, leerCuerpo, rutaSegura, servirEstatico } from './comun.js';
import { leerCredencial, verificarClave } from './credencial.js';
import { cambiarEmision, eliminar, guardarArchivo, leer, leerArchivoLic, leerArchivoReq, listar, marcar, quitarLic } from './almacen.js';
import { nombreModulo } from './modulos.js';
import { crearAvisos } from './avisos.js';
import { nombreAdjunto } from './correos.js';
import { comprobarLicencia, estadoLicencia } from './licencia.js';
import { leerMultipart, limiteDe } from './multipart.js';
import { leerReq } from './solicitud.js';
import { detalleAviso, fecha, paginaLicencia, seccionLicencia } from './vista-licencia.js';

const esDemo = (r) => r.tipo === 'demo'; // las solicitudes anteriores no tienen tipo: son de licencia

const estadoAviso = (a) => (!a ? '—' : a.estado === 'enviado' ? 'Enviado' : 'Pendiente');

const SESION_MS = 8 * 60 * 60_000;
const HTML = 'text/html; charset=utf-8';
const MAX_SUBIDA = 128 * 1024;

/** Red local o 100.64.0.0/10, la red privada de Tailscale (el cortafuegos la acepta solo por su interfaz). */
export function esRedPrivada(ip) {
  const v = String(ip ?? '').replace(/^::ffff:/i, '').split('%')[0].toLowerCase();
  if (net.isIPv4(v)) {
    const [a, b] = v.split('.').map(Number);
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return net.isIPv6(v) && (v === '::1' || /^(f[cd]|fe[89ab])/.test(v));
}

/** Cabeceras que agrega un proxy o túnel: si aparece alguna, se rechaza. */
export const reenviado = (cabeceras) => Object.keys(cabeceras).some((k) => /^(x-forwarded-|ngrok-|cf-)|^(forwarded|x-real-ip|via)$/.test(k));

/** El Host debe ser local (IP privada, localhost o nombre de red local): frena túneles TCP y reenlace de DNS. */
export function hostLocal(host) {
  const n = String(host ?? '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (net.isIP(n)) return esRedPrivada(n);
  return /^[a-z0-9-]+$/.test(n) || /^[a-z0-9.-]+\.(local|lan|home|home\.arpa)$/.test(n);
}

const documento = (titulo, cuerpo) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${h(titulo)} · Bandeja OmniGuard</title><link rel="stylesheet" href="/bandeja.css"><link rel="icon" href="/img/escudo.svg"></head><body><main>${cuerpo}</main></body></html>`;

export function crearBandeja(extra = {}, { avisos: compartidos } = {}) {
  const cfg = configurar(extra);
  const avisos = compartidos ?? crearAvisos(cfg); // los reintentos los lleva el sitio público, con la cola compartida
  const sesiones = new Map();
  const fallosIp = new Limite(5, 15 * 60_000);
  const fallosTotal = new Limite(30, 15 * 60_000);
  const css = () => fs.readFileSync(path.join(RAIZ, 'servidor', 'bandeja.css'));

  const responder = (req, res, estado, titulo, cuerpo, cabeceras = {}) =>
    enviar(req, res, estado, documento(titulo, cuerpo), HTML, { cacheControl: 'no-store', cabeceras: { 'Referrer-Policy': 'same-origin', ...cabeceras } });
  const irA = (res, destino, cabeceras = {}) => {
    res.writeHead(303, { ...CABECERAS, Location: destino, 'Cache-Control': 'no-store', 'Content-Length': 0, ...cabeceras });
    res.end();
  };
  const cookie = (valor, edad) => `bandeja=${valor}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${edad}`;

  function sesionDe(req, credencial) {
    const id = /(?:^|;\s*)bandeja=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
    const s = id && sesiones.get(id);
    if (!s) return null;
    if (s.vence < Date.now() || s.marca !== credencial.hash) {
      sesiones.delete(id);
      return null;
    }
    return { ...s, id };
  }

  const ingreso = (req, res, estado = 200, error = '') =>
    responder(req, res, estado, 'Ingresar', `<h1>Bandeja de solicitudes</h1>${error ? `<p class="error" role="alert">${h(error)}</p>` : ''}<form method="post" action="/ingresar"><label for="clave">Contraseña</label><input id="clave" name="clave" type="password" autocomplete="current-password" required autofocus maxlength="200"><button>Ingresar</button></form>`);

  const boton = (accion, s, texto, clase = '', extraCampos = '') =>
    `<form method="post" action="${accion}" class="enlinea"><input type="hidden" name="csrf" value="${s.csrf}">${extraCampos}<button class="${clase}">${texto}</button></form>`;

  function lista(req, res, s) {
    const items = listar(cfg.datos);
    const conAviso = !!(cfg.aviso.url && cfg.aviso.clave) || items.some((r) => r.aviso);
    const filas = items
      .map((r) => `<tr class="${r.atendida ? 'atendida' : ''}"><td><a href="/solicitud/${r.numero}">${r.numero}</a></td><td>${esDemo(r) ? 'Demo' : 'Licencia'}</td><td>${h(fecha(r.fecha))}</td><td>${h(r.nombre)}</td><td>${h(r.empresa)}</td><td>${estadoLicencia(r)}</td><td>${r.atendida ? 'Atendida' : 'Pendiente'}</td>${conAviso ? `<td>${estadoAviso(r.aviso)}</td>` : ''}</tr>`)
      .join('');
    const tabla = items.length ? `<div class="tabla"><table><thead><tr><th>Número</th><th>Tipo</th><th>Fecha</th><th>Nombre</th><th>Empresa</th><th>Licencia</th><th>Estado</th>${conAviso ? '<th>Aviso</th>' : ''}</tr></thead><tbody>${filas}</tbody></table></div>` : '<p>No hay solicitudes.</p>';
    responder(req, res, 200, 'Solicitudes', `<header><h1>Solicitudes</h1>${boton('/salir', s, 'Cerrar sesión', 'secundario')}</header>${tabla}`);
  }

  function detalle(req, res, s, r) {
    const dato = (t, v) => (v ? `<dt>${t}</dt><dd>${h(v)}</dd>` : '');
    const e = r.equipo;
    const cuerpo = `<p><a href="/">Volver a la lista</a></p><h1>${r.numero}</h1>
<dl>${dato('Tipo', esDemo(r) ? 'Demo' : 'Licencia')}${dato('Fecha', fecha(r.fecha))}${dato('Estado', r.atendida ? 'Atendida' : 'Pendiente')}${dato('Aviso', detalleAviso(r.aviso))}${dato('Nombre', r.nombre)}${dato('Empresa', r.empresa)}${dato('Correo', r.correo)}${dato('Teléfono', r.telefono)}${dato('Días y horarios', r.horario)}${dato(esDemo(r) ? 'Le interesa ver' : 'Módulos pedidos', (r.modulos ?? []).map(nombreModulo).join(', ') || (esDemo(r) ? 'Sin indicar' : 'Ninguno opcional'))}</dl>
${r.comentario ? `<h2>Comentario</h2><p class="texto">${h(r.comentario)}</p>` : ''}
${esDemo(r) ? '' : `<h2>Equipo</h2>${e ? `<dl>${dato('Nombre', e.nombre)}${dato('Sistema', e.sistema)}${dato('Fabricante', e.fabricante)}${dato('Modelo', e.modelo)}${dato('Versión de OmniGuard', e.version)}${dato('Solicitud .req', e.solicitud)}${dato('Cliente en el .req', e.cliente)}</dl>` : '<p>No adjuntó el archivo .req.</p>'}`}
${esDemo(r) ? '' : seccionLicencia(r)}
<p class="acciones">${r.tieneReq ? `<a class="boton" href="/solicitud/${r.numero}/req">Descargar .req</a>` : ''}
${boton(`/solicitud/${r.numero}/atendida`, s, r.atendida ? 'Marcar pendiente' : 'Marcar atendida', 'secundario', `<input type="hidden" name="valor" value="${r.atendida ? '0' : '1'}">`)}
<a class="peligro" href="/solicitud/${r.numero}/eliminar">Eliminar</a></p>`;
    responder(req, res, 200, r.numero, cuerpo);
  }

  async function formularioDe(req) {
    return new URLSearchParams((await leerCuerpo(req, 4096)).toString('utf8'));
  }

  /** Carga de un .req o un .lic: el csrf llega dentro del multipart. */
  async function subidaDe(req) {
    const limite = limiteDe(req.headers['content-type']);
    if (!limite) return { datos: await formularioDe(req) };
    const partes = leerMultipart(await leerCuerpo(req, MAX_SUBIDA), limite);
    const csrf = partes.find((p) => p.name === 'csrf' && p.filename === null)?.data.toString() ?? '';
    return { datos: new URLSearchParams({ csrf }), archivo: partes.find((p) => p.name === 'archivo' && p.filename)?.data };
  }

  const verLicencia = (req, res, s, r, estado = 200, error = '', cabeceras = {}) =>
    responder(req, res, estado, `Licencia ${r.numero}`, paginaLicencia({ r, csrf: s.csrf, boton, activo: avisos.correoActivo, conEnlace: !!cfg.url, error }), cabeceras);

  /** Acciones de la sección Licencia. Devuelve false si la ruta no corresponde. */
  function emision(req, res, s, r, accion, archivo) {
    const volver = () => irA(res, `/solicitud/${r.numero}/licencia`);
    const rechazar = (error, estado = 422) => verLicencia(req, res, s, r, estado, error);
    const enviando = avisos.correoActivo && r.emision?.envios?.['enviar-licencia']?.estado === 'pendiente';
    const espere = 'Hay un envío de la licencia pendiente. Espere a que termine.';
    const guardado = (nombre, contenido) => {
      try {
        return guardarArchivo(cfg.datos, r.numero, nombre, contenido, cfg.topes);
      } catch (e) {
        console.error(`No se pudo guardar un archivo: ${e.message}`);
        return false;
      }
    };
    const sinGuardar = () => rechazar('No se pudo guardar el archivo. Revise el espacio disponible.', 503);

    if (accion === 'req') {
      if (r.tieneLic) return rechazar('Quite primero la licencia cargada para reemplazar el archivo .req.', 409);
      if (!archivo) return rechazar('Elija el archivo .req.');
      const leido = leerReq(archivo);
      if (leido.error) return rechazar(leido.error);
      if (!guardado('solicitud.req', archivo)) return sinGuardar();
      cambiarEmision(cfg.datos, r.numero, (e) => {
        if (e.envios['pedir-req']?.estado === 'pendiente') delete e.envios['pedir-req'];
        return { equipo: leido.equipo };
      });
    } else if (accion === 'lic') {
      if (!r.tieneReq) return rechazar('Primero se necesita el archivo .req.', 409);
      if (enviando) return rechazar(espere, 409);
      if (!archivo) return rechazar('Elija el archivo .lic.');
      const { datos: lic, error } = comprobarLicencia(archivo, leerArchivoReq(cfg.datos, r.numero), { claves: cfg.claves });
      if (error) return rechazar(error);
      if (!guardado('licencia.lic', archivo)) return sinGuardar();
      cambiarEmision(cfg.datos, r.numero, (e) => {
        e.licencia = { numero: lic.number, cliente: lic.client, vence: lic.expiresOn, modulos: lic.modules, cargada: new Date().toISOString() };
        delete e.enviada; // la nueva todavía no se envió
        delete e.envios['enviar-licencia'];
        if (e.envios['pedir-req']?.estado === 'pendiente') delete e.envios['pedir-req'];
        return {};
      });
    } else if (accion === 'pedir-req') {
      if (!r.tieneReq && !r.tieneLic) avisos.pedir(r.numero, 'pedir-req');
    } else if (accion === 'enviar-licencia') {
      if (r.tieneLic && r.emision?.licencia) avisos.pedir(r.numero, 'enviar-licencia');
    } else if (accion === 'quitar-lic') {
      if (enviando) return rechazar(espere, 409);
      quitarLic(cfg.datos, r.numero);
      cambiarEmision(cfg.datos, r.numero, (e) => {
        delete e.licencia;
        delete e.enviada;
        delete e.envios['enviar-licencia'];
        return {};
      });
    } else if (accion === 'marcar-enviada') {
      if (r.tieneLic && !avisos.correoActivo)
        cambiarEmision(cfg.datos, r.numero, (e) => {
          e.enviada = new Date().toISOString();
          e.envios['enviar-licencia'] = { estado: 'enviado', fecha: e.enviada, manual: true };
          e.enlaces = [];
          return { atendida: true };
        });
    } else return false;
    volver();
  }

  /** Los POST solo se aceptan desde la propia bandeja. */
  function mismoOrigen(req) {
    const o = req.headers.origin;
    const sitio = req.headers['sec-fetch-site'];
    if (sitio && sitio !== 'same-origin' && sitio !== 'none') return false;
    if (!o) return true;
    try {
      return new URL(o).host === new URL(`http://${req.headers.host}`).host;
    } catch {
      return false;
    }
  }

  async function ingresar(req, res, credencial) {
    const ip = req.socket.remoteAddress ?? '';
    const datos = await formularioDe(req);
    if (fallosIp.lleno(ip) || fallosTotal.lleno('')) return ingreso(req, res, 429, 'Demasiados intentos. Espere 15 minutos.');
    fallosIp.sumar(ip); // se cuenta antes de verificar, para que las pruebas en paralelo no salten el freno
    fallosTotal.sumar('');
    if (!(await verificarClave(credencial, datos.get('clave') ?? ''))) return ingreso(req, res, 401, 'Contraseña incorrecta.');
    fallosIp.borrar(ip);
    fallosTotal.borrar('');
    for (const [k, v] of sesiones) if (v.vence < Date.now() || sesiones.size > 50) sesiones.delete(k);
    const id = crypto.randomBytes(32).toString('base64url');
    sesiones.set(id, { csrf: crypto.randomBytes(24).toString('base64url'), vence: Date.now() + SESION_MS, marca: credencial.hash });
    irA(res, '/', { 'Set-Cookie': cookie(id, SESION_MS / 1000) });
  }

  async function atender(req, res) {
    if (!esRedPrivada(req.socket.remoteAddress) || reenviado(req.headers) || !hostLocal(req.headers.host)) {
      cortar(req);
      return responder(req, res, 403, 'No disponible', '<h1>No disponible</h1><p>La bandeja solo se abre desde la red local o con Tailscale.</p>', { Connection: 'close' });
    }
    const ruta = rutaSegura(req.url);
    const lectura = req.method === 'GET' || req.method === 'HEAD';
    if (lectura && ruta === '/bandeja.css') return enviar(req, res, 200, css(), 'text/css; charset=utf-8');
    if (lectura && ruta && /^\/(fuentes\/|img\/escudo\.svg$)/.test(ruta) && servirEstatico(req, res, cfg.publico, ruta)) return;

    const credencial = leerCredencial(cfg.datos);
    if (!credencial) {
      cortar(req);
      return responder(req, res, lectura ? 200 : 403, 'Crear contraseña', `<h1>Falta la contraseña</h1><p>Cree la contraseña de la bandeja en una terminal de este equipo.</p><p>En una instalación de prueba, desde la carpeta del sitio:</p><pre>node servidor/clave.js</pre><p>En Linux instalado:</p><pre>sudo -u omniguard-sitio env SITIO_DATOS=/var/lib/omniguard-sitio node /opt/omniguard-sitio/servidor/clave.js</pre><p>Luego recargue esta página.</p>`);
    }
    if (!lectura && (req.method !== 'POST' || !mismoOrigen(req))) {
      cortar(req);
      return responder(req, res, 403, 'Rechazado', '<h1>Pedido rechazado</h1>', { Connection: 'close' });
    }
    if (req.method === 'POST' && ruta === '/ingresar') return ingresar(req, res, credencial);

    const s = sesionDe(req, credencial);
    if (!s) {
      if (!lectura) cortar(req);
      return ruta === '/' && lectura ? ingreso(req, res) : irA(res, '/');
    }
    let datos = null;
    let archivo;
    const subida = !lectura && /^\/solicitud\/([^/]+)\/(?:req|lic)$/.exec(ruta ?? '');
    if (subida) {
      try {
        ({ datos, archivo } = await subidaDe(req));
      } catch (e) {
        const r = leer(cfg.datos, subida[1]);
        if (!r || esDemo(r)) throw e;
        if (e.estado !== 413) return verLicencia(req, res, s, r, 400, 'El archivo llegó incompleto. Envíelo de nuevo.');
        cortar(req);
        return verLicencia(req, res, s, r, 413, 'El archivo es demasiado grande (máximo 64 KB).', { Connection: 'close' });
      }
    } else if (!lectura) datos = await formularioDe(req);
    if (datos && datos.get('csrf') !== s.csrf) return responder(req, res, 403, 'Rechazado', '<h1>Pedido rechazado</h1><p><a href="/">Volver</a></p>');

    if (datos && ruta === '/salir') {
      sesiones.delete(s.id);
      return irA(res, '/', { 'Set-Cookie': cookie('', 0) });
    }
    if (lectura && ruta === '/') return lista(req, res, s);

    const m = /^\/solicitud\/([^/]+)(?:\/(req|lic|atendida|eliminar|licencia|pedir-req|enviar-licencia|quitar-lic|marcar-enviada))?$/.exec(ruta ?? '');
    const r = m && leer(cfg.datos, m[1]);
    if (!r) return responder(req, res, 404, 'No encontrado', '<h1>No encontrado</h1><p><a href="/">Volver a la lista</a></p>');
    const accion = m[2];
    if (lectura && !accion) return detalle(req, res, s, r);
    if (lectura && accion === 'req' && r.tieneReq)
      return enviar(req, res, 200, leerArchivoReq(cfg.datos, r.numero), 'application/octet-stream', { cacheControl: 'no-store', cabeceras: { 'Content-Disposition': `attachment; filename="${r.numero}.req"` } });
    if (!esDemo(r)) {
      if (lectura && accion === 'licencia') return verLicencia(req, res, s, r);
      if (lectura && accion === 'lic' && r.tieneLic)
        return enviar(req, res, 200, leerArchivoLic(cfg.datos, r.numero), 'application/octet-stream', { cacheControl: 'no-store', cabeceras: { 'Content-Disposition': `attachment; filename="${nombreAdjunto(r.emision?.licencia?.numero ?? r.numero)}"` } });
      if (datos && emision(req, res, s, r, accion, archivo) !== false) return;
    }
    if (datos && accion === 'atendida') {
      marcar(cfg.datos, r.numero, datos.get('valor') === '1');
      return irA(res, `/solicitud/${r.numero}`);
    }
    if (lectura && accion === 'eliminar')
      return responder(req, res, 200, 'Eliminar', `<h1>Eliminar solicitud</h1><p>Se borrará ${r.numero}, de ${h(r.nombre)} (${h(r.empresa)}), junto con sus archivos. No se puede deshacer.</p><p class="acciones">${boton(`/solicitud/${r.numero}/eliminar`, s, 'Eliminar definitivamente', 'peligro')} <a href="/solicitud/${r.numero}">Cancelar</a></p>`);
    if (datos && accion === 'eliminar') {
      eliminar(cfg.datos, r.numero);
      return irA(res, '/');
    }
    responder(req, res, 404, 'No encontrado', '<h1>No encontrado</h1><p><a href="/">Volver a la lista</a></p>');
  }

  return endurecer(
    http.createServer((req, res) => {
      atender(req, res).catch((e) => {
        if (e.estado === 413) cortar(req);
        else console.error(e);
        if (!res.headersSent) enviar(req, res, e.estado ?? 500, 'Error.', 'text/plain; charset=utf-8', { cacheControl: 'no-store', cabeceras: { Connection: 'close' } });
      });
    }),
  );
}
