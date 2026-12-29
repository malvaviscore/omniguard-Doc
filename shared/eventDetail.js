// Frases legibles (español) para el historial de salud de dispositivos. Se usa en cliente y en pruebas.
import { padNo } from './credentialFormat.js';

/** Causas de alarma/falla informadas por los dispositivos (campo reason/cause). */
export const REASON_TEXT = {
  forced: 'puerta forzada',
  held_open: 'puerta abierta demasiado tiempo',
  tamper: 'sabotaje (tamper)',
  alarm: 'entrada de alarma',
  rex: 'botón de salida',
  manual: 'alarma forzada manualmente',
};

/** Motivos de la decisión de acceso con tarjeta (access_card_events.reason). */
export const CARD_REASON_TEXT = {
  acceso_autorizado: 'Acceso autorizado',
  tarjeta_desconocida: 'Tarjeta desconocida',
  tarjeta_no_grabada: 'Tarjeta no grabada',
  clave_invalida: 'Clave inválida (tarjeta de otro sistema)',
  datos_invalidos: 'Datos de la tarjeta inválidos',
  revocada: 'Credencial revocada',
  vencida: 'Credencial vencida',
  aun_no_vigente: 'Credencial aún no vigente',
  fuera_de_zona: 'Fuera de zona',
  requiere_regrabar: 'Requiere regrabar la tarjeta',
  tarjeta_desactualizada: 'Tarjeta desactualizada',
  run_no_coincide: 'El RUN de la tarjeta no coincide',
  empresa_no_coincide: 'La empresa de la tarjeta no coincide',
  lector_ocupado: 'Lector ocupado',
  error_lectura: 'Error de lectura',
  puerta_bloqueada: 'Puerta bloqueada',
};

/** Acciones manuales de puerta hechas desde el sistema (access_card_events.kind = 'manual'). */
export const MANUAL_DOOR_TEXT = { open: 'Apertura manual', release: 'Liberación manual', lock: 'Bloqueo manual', normal: 'Vuelta a modo normal' };
export const manualMessage = (ev) => ev?.message ?? MANUAL_DOOR_TEXT[ev?.action] ?? 'Acción manual';

/**
 * describeCardEvent({ granted, reason, person, credentialNumber, deviceName }) ->
 * "Acceso autorizado — Nombre Apellidos (N° 3) en Lector" / "Acceso denegado — Fuera de zona".
 */
export function describeCardEvent(ev) {
  if (ev?.kind === 'manual') return `${manualMessage(ev)} — ${ev.doorName ?? ev.deviceName ?? ''}${ev.operator ? ` por ${ev.operator}` : ''}`;
  const who = ev?.person ? `${ev.person}${ev.credentialNumber != null ? ` (N° ${padNo(ev.credentialNumber)})` : ''}` : null;
  const where = ev?.deviceName ? ` en ${ev.deviceName}` : '';
  if (ev?.granted) return `Acceso autorizado — ${who ?? 'sin nombre'}${where}`;
  const why = CARD_REASON_TEXT[ev?.reason] ?? ev?.reason ?? 'motivo desconocido';
  return `Acceso denegado — ${why}${who ? ` · ${who}` : ''}${where}`;
}

const STATUS_TEXT = { online: 'En línea', offline: 'Sin conexión', alarm: 'Alarma', fault: 'Falla', unknown: 'Desconocido' };

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const reasonText = (r) => REASON_TEXT[r] ?? r;

/**
 * describeHealth({ status, payload }) -> frase corta. Nunca devuelve JSON: lo desconocido se muestra como "Estado: <etiqueta>".
 */
export function describeHealth(entry) {
  const status = entry?.status ?? null;
  const p = entry?.payload && typeof entry.payload === 'object' ? entry.payload : {};

  if (p.event === 'ack') return `Alarma reconocida por ${str(p.by) ?? 'un operador'}`;

  if (status === 'online') return 'Conectado';

  if (status === 'offline') {
    const reason = str(p.reason);
    if (!reason) return 'Sin conexión';
    if (reason === 'desconexión MQTT') return 'Desconectado: se perdió la conexión MQTT';
    const m = /^sin health > (\d+)\s*s$/.exec(reason);
    if (m) return `Sin señal de vida por más de ${m[1]} s`;
    return `Sin conexión: ${reason}`;
  }

  if (status === 'alarm') {
    const cause = str(p.reason) ?? str(p.cause);
    const extra = str(p.message) ?? str(p.error);
    if (cause) return `Alarma: ${reasonText(cause)}`;
    if (extra) return `Alarma: ${extra}`;
    return 'Alarma';
  }

  if (status === 'fault') {
    const why = str(p.message) ?? str(p.error) ?? str(p.code) ?? str(p.reason);
    return why ? `Falla: ${why}` : 'Falla';
  }

  return `Estado: ${STATUS_TEXT[status] ?? status ?? 'desconocido'}`;
}
