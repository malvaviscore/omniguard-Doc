// Sección «Licencia» del buzón: resumen en el detalle y página guiada. Solo arma HTML; las acciones están en bandeja.js.
import { escapar as h } from './comun.js';
import { correoLicencia, correoPedirReq, fechaDia, linea, nombreAdjunto, nombresModulos } from './correos.js';
import { estadoLicencia } from './licencia.js';

export const fecha = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short' });
};

export const detalleAviso = (a) => {
  if (!a) return '';
  if (a.estado === 'enviado') return `${a.manual ? 'Enviado a mano' : 'Enviado'} el ${fecha(a.fecha)}`;
  const intentos = `${a.intentos === 1 ? '1 intento' : `${a.intentos || 0} intentos`}${a.ultimo ? `, último el ${fecha(a.ultimo)}` : ''}`;
  return a.estado === 'fallido' ? `No se pudo enviar (${intentos})` : `Pendiente (${intentos})`;
};

const ENVIOS = { 'pedir-req': 'Correo que pide el .req', 'req-recibido': 'Aviso de .req recibido', 'enviar-licencia': 'Correo con la licencia' };
const filas = (pares) => pares.filter(([, v]) => v).map(([t, v]) => `<dt>${t}</dt><dd>${h(v)}</dd>`).join('');
const resumen = (r) => `<dl>${filas([['Estado', estadoLicencia(r)], ...Object.entries(ENVIOS).map(([k, t]) => [t, detalleAviso(r.emision?.envios?.[k])])])}</dl>`;

export function seccionLicencia(r) {
  const estado = estadoLicencia(r);
  const paso = {
    'Falta el .req': 'Siguiente paso: pedir el archivo .req al cliente, o adjuntarlo si ya lo tiene.',
    'Esperando el .req (ya se pidió)': 'Siguiente paso: esperar el archivo del cliente, o adjuntarlo si lo envió por correo.',
    '.req recibido': 'Siguiente paso: generar el .lic en OmniGuard Licencias y cargarlo.',
    'Licencia cargada': 'Siguiente paso: enviar la licencia al cliente.',
    'Licencia enviada': 'La licencia ya se envió al cliente.',
  }[estado];
  const boton = { 'Licencia cargada': 'Enviar licencia al cliente', 'Licencia enviada': 'Ver o reenviar la licencia' }[estado] ?? 'Generar licencia';
  return `<h2>Licencia</h2>${resumen(r)}<p>${paso}</p><p><a class="boton" href="/solicitud/${r.numero}/licencia">${boton}</a></p>`;
}

const vistaPrevia = (para, { asunto, texto }, adjunto = '') =>
  `<h3>Vista previa del correo</h3><dl>${filas([['Para', para], ['Asunto', asunto], ['Adjunto', adjunto]])}</dl><pre>${h(texto)}</pre>`;

/** boton: el de bandeja.js (formulario con csrf). activo: hay envío de correos configurado. */
export function paginaLicencia({ r, csrf, boton, activo, conEnlace, error = '' }) {
  const ruta = `/solicitud/${r.numero}`;
  const envio = (t) => r.emision?.envios?.[t];
  const pendiente = (t) => activo && envio(t)?.estado === 'pendiente';
  const subir = (tipo, rotulo, texto, clase = '') =>
    `<form method="post" action="${ruta}/${tipo}" enctype="multipart/form-data"><input type="hidden" name="csrf" value="${csrf}"><label for="archivo-${tipo}">${rotulo}</label><input id="archivo-${tipo}" name="archivo" type="file" accept=".${tipo}" required><button class="${clase}">${texto}</button></form>`;
  const enviarCorreo = (tipo, nuevo, repetir) => {
    if (pendiente(tipo)) return '<p>El correo está pendiente de envío. Recargue la página para ver el resultado.</p>';
    const estado = envio(tipo)?.estado;
    return `<p class="acciones">${boton(`${ruta}/${tipo}`, { csrf }, estado === 'fallido' ? 'Reintentar' : estado === 'enviado' || (tipo === 'enviar-licencia' && r.emision?.enviada) ? repetir : nuevo)}</p>`;
  };

  const lic = r.tieneLic ? r.emision?.licencia : null;
  let cuerpo;
  if (lic) {
    const pedidos = [...(r.modulos ?? [])].sort().join();
    const avisos = [];
    if (pedidos !== [...lic.modulos].sort().join()) avisos.push(`Los módulos de la licencia difieren de los pedidos (${nombresModulos(r.modulos)}).`);
    const igual = (v) => linea(v).replace(/\s+/g, ' ').toLowerCase();
    if (igual(lic.cliente) !== igual(r.empresa)) avisos.push(`El cliente de la licencia (${lic.cliente || 'sin nombre'}) no coincide con la empresa de la solicitud (${r.empresa}).`);
    cuerpo = `<h2>Licencia cargada</h2><dl>${filas([['Número', lic.numero], ['Cliente', lic.cliente || '—'], ['Vencimiento', fechaDia(lic.vence)], ['Módulos', nombresModulos(lic.modulos)]])}</dl>
${avisos.map((a) => `<p class="destacado">${h(a)}</p>`).join('')}
${vistaPrevia(r.correo, correoLicencia(r, lic), nombreAdjunto(lic.numero))}
${activo
    ? enviarCorreo('enviar-licencia', 'Enviar licencia al cliente', 'Reenviar')
    : `<p class="destacado">El envío de correos no está configurado. Descargue el .lic, envíelo a mano y márquelo como enviado.</p>${r.emision?.enviada ? '' : `<p class="acciones">${boton(`${ruta}/marcar-enviada`, { csrf }, 'Marcar como enviada')}</p>`}`}
<p class="acciones"><a class="boton secundario" href="${ruta}/lic">Descargar .lic</a></p>
${pendiente('enviar-licencia') ? '' : `<h3>Reemplazar o quitar</h3>${subir('lic', 'Otro archivo .lic', 'Reemplazar .lic', 'secundario')}
<p class="acciones">${boton(`${ruta}/quitar-lic`, { csrf }, 'Quitar licencia cargada', 'secundario')}</p><p>Para reemplazar el archivo .req, quite primero la licencia cargada.</p>`}`;
  } else if (r.tieneReq) {
    const e = r.equipo ?? {};
    cuerpo = `<h2>Datos para la licencia</h2><dl>${filas([['Empresa', r.empresa], ['Módulos pedidos', nombresModulos(r.modulos)], ['Equipo', e.nombre], ['Sistema', e.sistema], ['Fabricante', e.fabricante], ['Modelo', e.modelo], ['Solicitud .req', e.solicitud]])}</dl>
<h2>Pasos</h2><ol>
<li><a href="${ruta}/req">Descargar .req</a></li>
<li>Abrirlo en OmniGuard Licencias, revisar los módulos y generar el .lic.</li>
<li>${subir('lic', 'Archivo .lic', 'Cargar .lic')}</li>
</ol>
<details><summary>Reemplazar el archivo .req</summary>${subir('req', 'Archivo .req', 'Adjuntar .req', 'secundario')}</details>`;
  } else {
    cuerpo = `<h2>Falta el archivo .req</h2>
${activo
    ? `${vistaPrevia(r.correo, correoPedirReq(r, conEnlace ? '[enlace personal]' : ''))}${enviarCorreo('pedir-req', 'Enviar correo al cliente', 'Reenviar correo al cliente')}`
    : '<p class="destacado">El envío de correos no está configurado. Pida el archivo .req al cliente desde su correo y adjúntelo aquí. Luego podrá descargar el .lic y enviarlo a mano.</p>'}
<h3>Adjuntar .req</h3><p>Si el cliente envió el archivo por correo, adjúntelo aquí.</p>${subir('req', 'Archivo .req', 'Adjuntar .req', 'secundario')}`;
  }
  return `<p><a href="${ruta}">Volver a la solicitud</a></p><h1>Licencia · ${r.numero}</h1>
${error ? `<p class="destacado" role="alert">${h(error)}</p>` : ''}${resumen(r)}${cuerpo}`;
}
