// Servidor público: páginas, estáticos y recepción del formulario. No tiene ninguna ruta hacia los datos guardados.
import http from 'node:http';
import { configurar } from './config.js';
import { Limite, cortar, endurecer, enviar, ipCliente, leerCuerpo, rutaSegura, servirEstatico } from './comun.js';
import { datosEmpresa, render } from './plantillas.js';
import { leerMultipart, limiteDe } from './multipart.js';
import { leerReq, validar } from './solicitud.js';
import { formulario } from './formulario.js';
import { NUMERO, cambiarEmision, guardar, guardarArchivo, leer, nuevoNumero } from './almacen.js';
import { crearAvisos } from './avisos.js';
import { enlaceValido } from './licencia.js';

export const MAX_CUERPO = 128 * 1024;
const HTML = 'text/html; charset=utf-8';

const PAGINAS = {
  '/': { plantilla: 'inicio', titulo: 'OmniGuard · Todo bajo control', descripcion: 'Plataforma de seguridad electrónica que reúne video, control de acceso, alarmas y automatización.' },
  '/productos': { plantilla: 'productos', titulo: 'Productos · OmniGuard', descripcion: 'Funciones siempre incluidas, seis módulos a elección, requisitos y compatibilidad de OmniGuard.' },
  '/quienes-somos': { plantilla: 'quienes-somos', titulo: 'Quiénes somos · OmniGuard', descripcion: 'Qué es OmniGuard, cómo trabaja y qué puede esperar de la plataforma.' },
  '/licencia': { plantilla: 'licencia', titulo: 'Adquiere una licencia · OmniGuard', descripcion: 'Pasos y formulario para solicitar una licencia de OmniGuard. Se cotiza según los módulos.' },
  '/licencia/gracias': { plantilla: 'gracias', titulo: 'Solicitud recibida · OmniGuard', descripcion: 'Confirmación de la solicitud de licencia.' },
  '/demo': { plantilla: 'demo', titulo: 'Solicita una demo · OmniGuard', descripcion: 'Solicite una demostración de OmniGuard al canal de ventas e indique qué le interesa ver.' },
  '/demo/gracias': { plantilla: 'gracias', titulo: 'Solicitud recibida · OmniGuard', descripcion: 'Confirmación de la solicitud de demo.' },
  '/privacidad': { plantilla: 'privacidad', titulo: 'Privacidad · OmniGuard', descripcion: 'Qué datos se guardan en este sitio y para qué.' },
};
const FORMULARIOS = { '/licencia': 'licencia', '/demo': 'demo' };
// Enlace personal para adjuntar el .req (llega por correo). No está en PAGINAS: solo se abre con un token válido.
const ARCHIVO = { plantilla: 'archivo', titulo: 'Adjuntar archivo .req · OmniGuard', descripcion: 'Envío del archivo .req de una solicitud de licencia.' };
const RUTA_ARCHIVO = '/licencia/archivo';
const ENLACE = /^\/licencia\/archivo\/(SOL-\d{8}-[0-9A-F]{8})\/([A-Za-z0-9_-]{43})$/;
const NO_ENCONTRADA = { plantilla: '404', titulo: 'Página no encontrada · OmniGuard', descripcion: 'La página pedida no existe.' };

export function crearPublico(extra = {}, { avisos: compartidos } = {}) {
  const cfg = configurar(extra);
  const intentos = new Limite(cfg.limites.intentos, 10 * 60_000);
  const porIp = new Limite(cfg.limites.porIp, 60 * 60_000);
  const total = new Limite(cfg.limites.total, 60 * 60_000);
  const avisos = compartidos ?? crearAvisos(cfg);

  function pagina(req, res, ruta, estado = 200, datos = {}, opciones) {
    const p = PAGINAS[ruta] ?? (ruta === RUTA_ARCHIVO ? ARCHIVO : NO_ENCONTRADA);
    const html = render(
      p.plantilla,
      {
        ...datosEmpresa(cfg.empresa),
        titulo: p.titulo,
        descripcion: p.descripcion,
        og_url: cfg.url ? cfg.url + ruta : '',
        og_imagen: `${cfg.url}/img/og.png`,
        actual_inicio: ruta === '/' ? ' aria-current="page"' : '',
        actual_productos: ruta === '/productos' ? ' aria-current="page"' : '',
        actual_quienes: ruta === '/quienes-somos' ? ' aria-current="page"' : '',
        actual_licencia: ruta === '/licencia' ? ' aria-current="page"' : '',
        actual_demo: ruta === '/demo' ? ' aria-current="page"' : '',
        sobre: ruta.startsWith('/demo') ? 'Demo' : 'Licencia',
        volver: ruta.startsWith('/demo') ? '/demo' : '/licencia',
        formulario: FORMULARIOS[ruta] ? formulario(datos.valores, datos.errores, FORMULARIOS[ruta]) : '',
        ...datos,
      },
      cfg.publico,
    );
    enviar(req, res, estado, html, HTML, opciones);
  }

  /** Error del formulario: JSON si lo pide el script, o la página con los datos cargados. */
  function rechazar(req, res, ruta, estado, { errores = {}, valores = {}, general = '' }) {
    const opciones = { cacheControl: 'no-store', cabeceras: estado === 413 ? { Connection: 'close' } : {} };
    if (String(req.headers.accept).includes('application/json'))
      return enviar(req, res, estado, JSON.stringify({ errores, error: general }), 'application/json; charset=utf-8', opciones);
    const aviso = general || `Revise los campos marcados.${ruta === '/licencia' ? ' Si adjuntó un archivo, vuelva a elegirlo.' : ''}`;
    pagina(req, res, ruta, estado, { errores, valores, aviso }, opciones);
  }

  const confirmar = (res, ruta, numero) => {
    res.writeHead(303, { Location: `${ruta}/gracias?n=${numero}`, 'Cache-Control': 'no-store', 'Content-Length': 0 });
    res.end();
  };

  async function recibir(req, res, ruta) {
    const tipo = FORMULARIOS[ruta];
    const ip = ipCliente(req);
    const saturado = 'Recibimos demasiados envíos. Espere un rato y vuelva a intentarlo.';
    if (intentos.lleno(ip)) {
      cortar(req);
      return rechazar(req, res, ruta, 429, { general: saturado });
    }
    intentos.sumar(ip);
    const limite = limiteDe(req.headers['content-type']);
    if (!limite) {
      cortar(req);
      return rechazar(req, res, ruta, 415, { general: 'El formulario no llegó en el formato esperado.' });
    }
    let partes;
    try {
      partes = leerMultipart(await leerCuerpo(req, MAX_CUERPO), limite);
    } catch (e) {
      if (e.estado === 413) {
        cortar(req);
        return rechazar(req, res, ruta, 413, { general: `El envío es demasiado grande.${ruta === '/licencia' ? ' El archivo .req no puede superar los 64 KB.' : ''}` });
      }
      return rechazar(req, res, ruta, 400, { general: 'El formulario llegó incompleto. Envíelo de nuevo.' });
    }
    const r = validar(partes, tipo);
    if (r.trampa) return confirmar(res, ruta, nuevoNumero()); // a un robot se le responde como si todo fuera bien
    if (Object.keys(r.errores).length) return rechazar(req, res, ruta, 422, r);
    if (porIp.lleno(ip) || total.lleno('')) return rechazar(req, res, ruta, 429, { valores: r.valores, general: saturado });
    let numero;
    try {
      const { consentimiento, ...datos } = r.valores;
      const aviso = avisos.activo ? { aviso: { estado: 'pendiente', intentos: 0 } } : {};
      numero = guardar(cfg.datos, { tipo, ...datos, consentimiento, equipo: r.equipo, ...aviso }, r.req, cfg.topes);
    } catch (e) {
      console.error(`No se pudo guardar una solicitud: ${e.message}`);
      return rechazar(req, res, ruta, 503, { valores: r.valores, general: 'No podemos recibir la solicitud en este momento. Inténtelo más tarde.' });
    }
    porIp.sumar(ip);
    total.sumar('');
    confirmar(res, ruta, numero);
    avisos.encolar(numero); // sin esperar: el cliente no depende de n8n
  }

  const solicitudDe = (camino) => {
    const m = ENLACE.exec(camino);
    const r = m && leer(cfg.datos, m[1]);
    return r && enlaceValido(r, m[2]) ? r : null;
  };

  /** Con r muestra el número y el formulario; sin r, el mismo «no es válido» para cualquier motivo. */
  function paginaArchivo(req, res, camino, estado, r, datos = {}) {
    pagina(
      req,
      res,
      RUTA_ARCHIVO,
      estado,
      { og_url: '', sin_indice: true, invalido: !r, numero: r?.numero ?? '', accion: r ? camino : '', completo: !!r?.tieneLic, abierto: !!r && !r.tieneLic, ...datos },
      { cacheControl: 'no-store', cabeceras: { 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', ...(estado === 413 && { Connection: 'close' }) } },
    );
  }

  async function recibirReq(req, res, camino) {
    const ip = ipCliente(req);
    const fallo = (estado, aviso) => {
      const r = solicitudDe(camino);
      paginaArchivo(req, res, camino, r ? estado : 404, r, { aviso });
    };
    const cortado = (estado, aviso) => {
      cortar(req);
      fallo(estado, aviso);
    };
    if (intentos.lleno(ip)) return cortado(429, 'Recibimos demasiados envíos. Espere un rato y vuelva a intentarlo.');
    intentos.sumar(ip);
    const previa = solicitudDe(camino);
    if (!previa) return cortado(404);
    if (previa.tieneLic) return cortado(409);
    const limite = limiteDe(req.headers['content-type']);
    if (!limite) return cortado(415, 'El archivo no llegó en el formato esperado.');
    let partes;
    try {
      partes = leerMultipart(await leerCuerpo(req, MAX_CUERPO), limite);
    } catch (e) {
      if (e.estado === 413) return cortado(413, 'El envío es demasiado grande. El archivo .req no puede superar los 64 KB.');
      return fallo(400, 'El archivo llegó incompleto. Envíelo de nuevo.');
    }
    const [p] = partes;
    if (partes.length !== 1 || p.name !== 'req' || !p.filename) return fallo(422, 'Elija el archivo .req.');
    const leido = leerReq(p.data);
    if (leido.error) return fallo(422, leido.error);
    const r = solicitudDe(camino); // pudo cambiar mientras llegaba el archivo
    if (!r || r.tieneLic) return fallo(409);
    if (porIp.lleno(ip) || total.lleno('')) return fallo(429, 'Recibimos demasiados envíos. Espere un rato y vuelva a intentarlo.'); // cada archivo genera un aviso
    try {
      guardarArchivo(cfg.datos, r.numero, 'solicitud.req', p.data, cfg.topes);
      cambiarEmision(cfg.datos, r.numero, (e) => {
        if (e.envios['pedir-req']?.estado === 'pendiente') delete e.envios['pedir-req']; // ya no hace falta pedirlo
        return { equipo: leido.equipo };
      });
    } catch (e) {
      console.error(`No se pudo guardar un .req: ${e.message}`);
      return fallo(503, 'No podemos recibir el archivo en este momento. Inténtelo más tarde.');
    }
    porIp.sumar(ip);
    total.sumar('');
    res.writeHead(303, { Location: `${camino}?ok=1`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Length': 0 });
    res.end();
    avisos.pedir(r.numero, 'req-recibido'); // aviso al usuario; al cliente nunca se le escribe desde aquí
  }

  function archivo(req, res, camino) {
    if (req.method === 'POST') return recibirReq(req, res, camino);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      cortar(req);
      return enviar(req, res, 405, 'Método no permitido.', 'text/plain; charset=utf-8', { cabeceras: { Allow: 'GET, HEAD, POST', Connection: 'close' } });
    }
    const r = solicitudDe(camino); // abrir el enlace no cambia nada
    const recibido = !!r?.tieneReq && !r.tieneLic && new URLSearchParams(String(req.url).split('?')[1] ?? '').get('ok') === '1';
    paginaArchivo(req, res, camino, r ? 200 : 404, r, { recibido });
  }

  function atender(req, res) {
    const camino = String(req.url).split('?')[0];
    if (camino.startsWith(`${RUTA_ARCHIVO}/`)) return archivo(req, res, camino); // el token puede empezar con «-»
    const ruta = rutaSegura(req.url);
    if (req.method === 'POST' && FORMULARIOS[ruta]) return recibir(req, res, ruta);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      cortar(req);
      return enviar(req, res, 405, 'Método no permitido.', 'text/plain; charset=utf-8', { cabeceras: { Allow: FORMULARIOS[ruta] ? 'GET, HEAD, POST' : 'GET, HEAD', Connection: 'close' } });
    }
    if (ruta === '/salud') return enviar(req, res, 200, '{"ok":true}', 'application/json; charset=utf-8', { cacheControl: 'no-store' });
    if (ruta === '/licencia/gracias' || ruta === '/demo/gracias') {
      const n = new URLSearchParams(String(req.url).split('?')[1] ?? '').get('n') ?? '';
      return pagina(req, res, ruta, 200, { numero: NUMERO.test(n) ? n : '' }, { cacheControl: 'no-store' });
    }
    if (ruta && PAGINAS[ruta]) return pagina(req, res, ruta);
    if (ruta && servirEstatico(req, res, cfg.publico, ruta)) return;
    pagina(req, res, '/404', 404);
  }

  const servidor = endurecer(
    http.createServer((req, res) => {
      Promise.resolve()
        .then(() => atender(req, res))
        .catch((e) => {
          console.error(e);
          if (!res.headersSent) enviar(req, res, 500, 'Error del servidor.', 'text/plain; charset=utf-8', { cacheControl: 'no-store' });
        });
    }),
  );
  // Los avisos pendientes se revisan mientras el sitio está abierto.
  return servidor.on('listening', avisos.iniciar).on('close', avisos.detener);
}
