// Asunto y texto (simple) de los correos a clientes. La vista previa del buzón usa estas mismas funciones.
import { nombreModulo } from './modulos.js';

/** Una sola línea y sin caracteres de control. */
export const linea = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
export const fechaDia = (s) => (s ? s.split('-').reverse().join('-') : 'Sin vencimiento');
export const nombresModulos = (lista) => (lista ?? []).map(nombreModulo).join(', ') || 'Ninguno opcional';
export const nombreAdjunto = (numero) => `${String(numero).replace(/[^A-Za-z0-9_-]/g, '_')}.lic`;

export function correoPedirReq(r, enlace) {
  const entrega = enlace
    ? [
        'Adjunte el archivo en este enlace personal (vence en 30 días):',
        enlace,
        '',
        'El servicio de publicación puede mostrar antes una página de advertencia en inglés: pulse «Visit Site» para continuar.',
        '',
        'Si lo prefiere, responda este correo adjuntando el archivo .req.',
      ]
    : ['Para enviarlo, responda este correo adjuntando el archivo .req.'];
  return {
    asunto: `OmniGuard: falta el archivo .req de la solicitud ${r.numero}`,
    texto: [
      `Hola, ${linea(r.nombre)}:`,
      '',
      `Recibimos su solicitud de licencia ${r.numero}. Para emitir la licencia hace falta el archivo .req de su servidor.`,
      '',
      'Cómo generarlo:',
      '1. Abra OmniGuard en el servidor donde se va a usar e ingrese como Administrador.',
      '2. Vaya a Configuración, Licencia. Si todavía no tiene licencia, se muestra directamente la pantalla «Active OmniGuard».',
      '3. Descargue la solicitud con el botón «Generar solicitud (.req)».',
      '',
      ...entrega,
      '',
      'OmniGuard',
    ].join('\n'),
  };
}

/** lic: los datos guardados en emision.licencia. */
export function correoLicencia(r, lic) {
  return {
    asunto: `OmniGuard: licencia ${linea(lic.numero)}`,
    texto: [
      `Hola, ${linea(r.nombre)}:`,
      '',
      `Adjuntamos la licencia de OmniGuard de la solicitud ${r.numero}.`,
      '',
      `Número de licencia: ${linea(lic.numero)}`,
      `Módulos: ${nombresModulos(lic.modulos)}`,
      `Vencimiento: ${fechaDia(lic.vence)}`,
      '',
      'Cómo cargarla:',
      `1. Guarde el archivo adjunto ${nombreAdjunto(lic.numero)}.`,
      '2. Abra OmniGuard en el mismo servidor donde generó el archivo .req e ingrese como Administrador.',
      '3. Vaya a Configuración, Licencia. Si todavía no tiene licencia, se muestra directamente la pantalla «Active OmniGuard».',
      '4. En «Cargar licencia (.lic)», elija el archivo y pulse «Cargar» (o «Reemplazar», si ya había una).',
      '',
      'La licencia sirve solo para ese equipo.',
      '',
      'OmniGuard',
    ].join('\n'),
  };
}
