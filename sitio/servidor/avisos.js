// Envíos a n8n (en este mismo equipo), de a uno: aviso de cada solicitud nueva, aviso de .req recibido y correos a clientes.
// Todo queda guardado antes de enviar: si falla, se reintenta.
import { anotarAviso, cambiarEmision, leer, leerArchivoLic, listar } from './almacen.js';
import { correoLicencia, correoPedirReq, nombreAdjunto } from './correos.js';
import { nuevoEnlace } from './licencia.js';
import { nombreModulo } from './modulos.js';

const DE_CLIENTE = ['pedir-req', 'enviar-licencia']; // salen por CORREO_URL y solo a pedido desde el buzón

const MAX_RESPUESTA = 4096;
const INTENTOS_SEGUIDOS = 12; // después, un aviso se intenta como mucho una vez por hora; un correo a clientes queda fallido
const HORA_MS = 60 * 60_000;

/** Solo lo necesario para responder: nada del .req, del equipo ni del consentimiento. */
function cuerpoDe(r, urlBandeja) {
  const demo = r.tipo === 'demo';
  return {
    numero: r.numero,
    tipo: demo ? 'demo' : 'licencia',
    fecha: r.fecha,
    nombre: r.nombre,
    empresa: r.empresa,
    correo: r.correo,
    telefono: r.telefono ?? '',
    modulos: (r.modulos ?? []).map(nombreModulo),
    preferencia: demo ? (r.horario ?? '') : '',
    comentario: r.comentario ?? '',
    tieneReq: r.tieneReq,
    enlace: urlBandeja ? `${urlBandeja}/solicitud/${r.numero}` : '',
  };
}

/** JSON de la respuesta leyendo como máximo 4 KB, o null. */
async function leerJson(res) {
  const trozos = [];
  let total = 0;
  for await (const t of res.body ?? []) {
    total += t.length;
    if (total > MAX_RESPUESTA) return null;
    trozos.push(t);
  }
  try {
    return JSON.parse(Buffer.concat(trozos).toString('utf8'));
  } catch {
    return null;
  }
}

// Nunca el mensaje del error: podría repetir datos o la clave.
const tipoDe = (e) => String((e?.name === 'TimeoutError' ? e.name : (e?.cause?.code ?? e?.code ?? e?.name)) || 'error');

export function crearAvisos(cfg, { fetch = globalThis.fetch, ahora = Date.now, registrar = console.error } = {}) {
  const { url, clave, urlBandeja = '', cadaMs = 5 * 60_000, esperaMs = 60_000, error } = cfg.aviso ?? {};
  const correo = cfg.correo ?? {};
  const activo = !!(url && clave);
  const correoActivo = !!(correo.url && correo.clave);
  const enCola = new Set();
  let cola = Promise.resolve();
  let reloj = null;
  let detenido = false;
  if (error) registrar(error);
  if (correo.error) registrar(correo.error);

  const iso = () => new Date(ahora()).toISOString();

  /** POST con confirmación {ok, numero}. Devuelve '' o el motivo del fallo. */
  async function publicar(destino, llave, cuerpo) {
    try {
      const res = await fetch(destino, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(esperaMs),
        headers: { 'Content-Type': 'application/json', 'X-OmniGuard-Clave': llave },
        body: JSON.stringify(cuerpo),
      });
      if (!res.ok) {
        await res.body?.cancel();
        return `HTTP ${res.status}`;
      }
      const j = await leerJson(res);
      return j?.ok !== true || j.numero !== cuerpo.numero ? 'respuesta sin confirmación' : '';
    } catch (e) {
      return tipoDe(e);
    }
  }

  async function enviarSolicitud(numero) {
    const r = leer(cfg.datos, numero);
    if (detenido || r?.aviso?.estado !== 'pendiente') return;
    const intentos = (Number(r.aviso.intentos) || 0) + 1;
    const motivo = await publicar(url, clave, cuerpoDe(r, urlBandeja));
    anotarAviso(cfg.datos, numero, motivo ? { estado: 'pendiente', intentos, ultimo: iso() } : { estado: 'enviado', intentos, fecha: iso() });
    if (motivo) registrar(`Aviso ${numero} pendiente (intento ${intentos}): ${motivo}`);
  }

  /** Cuerpo del envío, o null si ya no corresponde. */
  function componer(r, tipo) {
    if (tipo === 'req-recibido') return { ...cuerpoDe(r, urlBandeja), evento: tipo };
    const base = { numero: r.numero, tipo, para: r.correo };
    if (tipo === 'pedir-req') {
      let enlace = '';
      if (cfg.url) {
        // Un token por intento: el texto claro no se guarda y los anteriores siguen sirviendo.
        const nuevo = nuevoEnlace(r.emision?.enlaces, ahora());
        cambiarEmision(cfg.datos, r.numero, (e) => void (e.enlaces = nuevo.enlaces));
        enlace = `${cfg.url}/licencia/archivo/${r.numero}/${nuevo.token}`;
      }
      return { ...base, ...correoPedirReq(r, enlace) };
    }
    const lic = r.emision?.licencia;
    if (!r.tieneLic || !lic) return null;
    return { ...base, ...correoLicencia(r, lic), adjunto: { nombre: nombreAdjunto(lic.numero), contenido: leerArchivoLic(cfg.datos, r.numero).toString('base64') } };
  }

  async function enviarEmision(numero, tipo) {
    const r = leer(cfg.datos, numero);
    const actual = r?.emision?.envios?.[tipo];
    if (detenido || actual?.estado !== 'pendiente') return;
    const cuerpo = componer(r, tipo);
    if (!cuerpo) return;
    const cliente = DE_CLIENTE.includes(tipo);
    const intentos = (Number(actual.intentos) || 0) + 1;
    const motivo = await publicar(cliente ? correo.url : url, cliente ? correo.clave : clave, cuerpo);
    // Se relee: si se eliminó la solicitud o se anuló el envío mientras tanto, no se escribe nada.
    cambiarEmision(cfg.datos, numero, (e) => {
      if (e.envios[tipo]?.estado !== 'pendiente') return false;
      if (motivo) {
        e.envios[tipo] = { estado: cliente && intentos >= INTENTOS_SEGUIDOS ? 'fallido' : 'pendiente', intentos, ultimo: iso() };
        return {};
      }
      const fecha = iso();
      e.envios[tipo] = { estado: 'enviado', intentos, fecha };
      if (tipo === 'pedir-req') e.pedido = fecha;
      if (tipo !== 'enviar-licencia') return {};
      e.enviada = fecha;
      e.enlaces = [];
      return { atendida: true };
    });
    if (motivo) registrar(`Envío ${tipo} ${numero} sin salir (intento ${intentos}): ${motivo}`);
  }

  /** Envíos de a uno. Devuelve la promesa de la cola, que nunca se rechaza. */
  function encolar(numero, tipo = 'solicitud') {
    const marca = `${numero} ${tipo}`;
    if (!(DE_CLIENTE.includes(tipo) ? correoActivo : activo) || enCola.has(marca)) return cola;
    enCola.add(marca);
    cola = cola
      .then(() => (tipo === 'solicitud' ? enviarSolicitud(numero) : enviarEmision(numero, tipo)))
      .catch((e) => registrar(`Envío ${marca} sin anotar: ${tipoDe(e)}`))
      .finally(() => enCola.delete(marca));
    return cola;
  }

  /** Anota un envío nuevo de la emisión y lo encola. Si ya está pendiente, no hace nada (doble clic). */
  function pedir(numero, tipo) {
    if (!(DE_CLIENTE.includes(tipo) ? correoActivo : activo)) return cola;
    const anotado = cambiarEmision(cfg.datos, numero, (e) => {
      if (e.envios[tipo]?.estado === 'pendiente') return false;
      e.envios[tipo] = { estado: 'pendiente', intentos: 0 };
      return {};
    });
    return anotado ? encolar(numero, tipo) : cola;
  }

  const enEspera = (a) => a.intentos >= INTENTOS_SEGUIDOS && Math.abs(ahora() - Date.parse(a.ultimo)) < HORA_MS;

  function revisar() {
    if (!activo && !correoActivo) return cola;
    try {
      for (const { numero, aviso, emision } of listar(cfg.datos).reverse()) {
        if (aviso?.estado === 'pendiente' && !enEspera(aviso)) encolar(numero);
        for (const [tipo, envio] of Object.entries(emision?.envios ?? {}))
          if (envio.estado === 'pendiente' && !enEspera(envio)) encolar(numero, tipo);
      }
    } catch (e) {
      registrar(`No se pudieron revisar los avisos: ${tipoDe(e)}`);
    }
    return cola;
  }

  function detener() {
    detenido = true;
    clearInterval(reloj);
    reloj = null;
  }

  function iniciar() {
    detener();
    detenido = false;
    if (!activo && !correoActivo) return cola;
    reloj = setInterval(revisar, cadaMs);
    reloj.unref();
    return revisar();
  }

  return { activo, correoActivo, encolar, pedir, revisar, iniciar, detener };
}
