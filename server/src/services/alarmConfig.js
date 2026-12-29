// Configuración por tipo de alarma: normalización y validación (icono, color, sonido, tiempos, destinatarios).
import { db } from '../db.js';
import { ALARM_ICONS, ALARM_SOUNDS, SOUND_MODES } from '../constants.js';

export const parseJson = (s, d = null) => {
  try {
    return s == null || s === '' ? d : JSON.parse(s);
  } catch {
    return d;
  }
};

const intArr = (v) => (Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : []);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const DEFAULT_SOUND = { mode: 'none', file: null };
export const DEFAULT_TIMES = { responseMaxMin: null, resolutionMinMin: null, resolutionMaxMin: null };
export const RECIPIENT_MODES = ['everyone', 'roles', 'users', 'advanced', 'profiles', 'auto_assign'];
export const FALLBACK_MODES = ['everyone', 'roles', 'users'];
export const ALARM_KINDS = ['simple', 'collaborative'];
export const EXPORT_FORMATS = ['pdf', 'html', 'xml', 'zip'];

export function normalizeSound(raw) {
  const o = typeof raw === 'string' ? parseJson(raw, null) : raw;
  if (!o || !SOUND_MODES.includes(o.mode) || o.mode === 'none') return { ...DEFAULT_SOUND };
  return { mode: o.mode, file: ALARM_SOUNDS.includes(o.file) ? o.file : ALARM_SOUNDS[0] };
}

export function normalizeTimes(raw) {
  const o = (typeof raw === 'string' ? parseJson(raw, null) : raw) ?? {};
  const n = (v) => (Number.isInteger(v) && v > 0 ? v : null);
  return { responseMaxMin: n(o.responseMaxMin), resolutionMinMin: n(o.resolutionMinMin), resolutionMaxMin: n(o.resolutionMaxMin) };
}

const normPool = (p) => {
  if (!p || typeof p !== 'object') return null;
  const v = { roleIds: intArr(p.roleIds), userIds: intArr(p.userIds) };
  return v.roleIds.length || v.userIds.length ? v : null;
};

const normRule = (r) => {
  const sch = r?.schedule && typeof r.schedule === 'object' ? r.schedule : null;
  return {
    areas: { deviceGroupIds: intArr(r?.areas?.deviceGroupIds), mapIds: intArr(r?.areas?.mapIds) },
    schedule: sch
      ? { days: [...new Set((Array.isArray(sch.days) ? sch.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort(), from: String(sch.from ?? '00:00'), to: String(sch.to ?? '23:59') }
      : null,
    roleIds: intArr(r?.roleIds),
    userIds: intArr(r?.userIds),
  };
};

/** Destinatarios con todos los campos presentes. Sin configuración = todos (modo 'everyone'). */
export function normalizeRecipients(raw) {
  const o = (typeof raw === 'string' ? parseJson(raw, null) : raw) ?? {};
  return {
    mode: RECIPIENT_MODES.includes(o.mode) ? o.mode : 'everyone',
    roleIds: intArr(o.roleIds),
    userIds: intArr(o.userIds),
    rules: Array.isArray(o.rules) ? o.rules.map(normRule) : [],
    // Respaldo: usuarios/roles (modo 'roles' o 'users', por omisión ambas listas) o mode: 'everyone' (visible para todos).
    fallback: { mode: FALLBACK_MODES.includes(o.fallback?.mode) ? o.fallback.mode : null, roleIds: intArr(o.fallback?.roleIds), userIds: intArr(o.fallback?.userIds) },
    // Fase 3A (auto_assign): grupo explícito de candidatos; null = los usuarios con perfil que coincida.
    pool: normPool(o.pool),
    onlyAvailable: !!o.onlyAvailable,
    autoAssign: Number.isInteger(Number(o.autoAssign?.roleId)) && Number(o.autoAssign?.roleId) > 0 ? { roleId: Number(o.autoAssign.roleId) } : null,
  };
}

const roleExists = (id) => !!db.prepare('SELECT 1 FROM roles WHERE id = ?').get(id);
const userExists = (id) => !!db.prepare('SELECT 1 FROM users WHERE id = ? AND active = 1').get(id);

/** Valida el cuerpo de destinatarios (estricto). Devuelve {value} o {error}. */
export function validateRecipients(body) {
  if (body === null || body === undefined) return { value: normalizeRecipients(null) };
  if (typeof body !== 'object' || Array.isArray(body)) return { error: 'Destinatarios inválidos.' };
  if (!RECIPIENT_MODES.includes(body.mode ?? 'everyone')) return { error: `Modo de destinatarios inválido (${RECIPIENT_MODES.join(', ')}).` };
  if (body.fallback?.mode !== undefined && body.fallback.mode !== null && !FALLBACK_MODES.includes(body.fallback.mode)) return { error: 'Modo de respaldo inválido (everyone, roles, users).' };
  const v = normalizeRecipients(body);
  const checkIds = (roleIds, userIds, where) => {
    for (const r of roleIds) if (!roleExists(r)) return `${where}: rol inexistente (#${r}).`;
    for (const u of userIds) if (!userExists(u)) return `${where}: usuario inexistente o inactivo (#${u}).`;
    return null;
  };
  let e = checkIds(v.roleIds, v.userIds, 'Destinatarios') ?? checkIds(v.fallback.roleIds, v.fallback.userIds, 'Respaldo');
  if (e) return { error: e };
  if (v.autoAssign && !roleExists(v.autoAssign.roleId)) return { error: 'Asignación automática: rol inexistente.' };
  if (v.pool) {
    e = checkIds(v.pool.roleIds, v.pool.userIds, 'Grupo de asignación');
    if (e) return { error: e };
  }
  if (v.mode === 'roles' && !v.roleIds.length) return { error: 'Indique al menos un rol destinatario.' };
  if (v.mode === 'users' && !v.userIds.length) return { error: 'Indique al menos un usuario destinatario.' };
  if (v.mode === 'advanced') {
    if (!v.rules.length) return { error: 'Indique al menos una regla.' };
    if (v.rules.length > 20) return { error: 'Máximo 20 reglas.' };
    for (const [i, r] of v.rules.entries()) {
      const w = `Regla ${i + 1}`;
      if (!r.roleIds.length && !r.userIds.length) return { error: `${w}: indique roles o usuarios.` };
      e = checkIds(r.roleIds, r.userIds, w);
      if (e) return { error: e };
      for (const g of r.areas.deviceGroupIds) if (!db.prepare('SELECT 1 FROM device_groups WHERE id = ?').get(g)) return { error: `${w}: grupo de dispositivos inexistente.` };
      for (const m of r.areas.mapIds) if (!db.prepare('SELECT 1 FROM maps WHERE id = ?').get(m)) return { error: `${w}: mapa inexistente.` };
      if (r.schedule) {
        if (!r.schedule.days.length) return { error: `${w}: el horario necesita al menos un día.` };
        if (!HHMM.test(r.schedule.from) || !HHMM.test(r.schedule.to)) return { error: `${w}: horas inválidas (HH:MM).` };
      }
    }
  }
  return { value: v };
}

/** Valida sonido {mode, file}. */
export function validateSound(body) {
  if (body === null || body === undefined) return { value: { ...DEFAULT_SOUND } };
  if (typeof body !== 'object' || !SOUND_MODES.includes(body.mode)) return { error: 'Sonido inválido (modo none, once o loop).' };
  if (body.mode === 'none') return { value: { ...DEFAULT_SOUND } };
  if (!ALARM_SOUNDS.includes(body.file)) return { error: `Sonido inválido (${ALARM_SOUNDS.join(', ')}).` };
  return { value: { mode: body.mode, file: body.file } };
}

/** Valida tiempos {responseMaxMin, resolutionMinMin, resolutionMaxMin} (minutos, 1 a 43200 o null). */
export function validateTimes(body) {
  if (body === null || body === undefined) return { value: { ...DEFAULT_TIMES } };
  if (typeof body !== 'object' || Array.isArray(body)) return { error: 'Tiempos inválidos.' };
  const out = {};
  for (const k of ['responseMaxMin', 'resolutionMinMin', 'resolutionMaxMin']) {
    const v = body[k];
    if (v === undefined || v === null || v === '') out[k] = null;
    else if (Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 43200) out[k] = Number(v);
    else return { error: `Tiempo inválido (${k}): 1 a 43200 minutos.` };
  }
  if (out.resolutionMinMin && out.resolutionMaxMin && out.resolutionMinMin > out.resolutionMaxMin)
    return { error: 'El tiempo mínimo de resolución no puede superar al máximo.' };
  return { value: out };
}

export const validIcon = (v) => v === null || v === undefined || v === '' || ALARM_ICONS.includes(v);
export const validColor = (v) => v === null || v === undefined || v === '' || /^#[0-9a-fA-F]{6}$/.test(String(v));

