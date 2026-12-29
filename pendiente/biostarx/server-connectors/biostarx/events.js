// Lectura de eventos de BioStar X con cursor (sin tiempo real confirmado: se consulta cada pocos segundos).
// Funciones puras: reciben una funcion de busqueda y el cursor anterior; devuelven eventos nuevos y el cursor siguiente.

// Categorias de OmniGuard.
export const CATEGORIES = ['access_granted', 'access_denied', 'door_forced', 'door_held', 'device_offline', 'device_online', 'alarm', 'other'];

// Codigo de evento de BioStar -> categoria. Los codigos exactos no estan confirmados por la documentacion publica
// (son los que usa el simulador); por eso categorize() tambien clasifica por nombre.
export const EVENT_CODE_CATEGORY = {
  4097: 'access_granted', 4098: 'access_granted', 4099: 'access_granted', 4100: 'access_granted', 4102: 'access_granted',
  4103: 'access_granted', 4104: 'access_granted',
  4352: 'access_denied', 4353: 'access_denied', 4358: 'access_denied', 4359: 'access_denied',
  20224: 'alarm', // sabotaje
  20480: 'door_forced', 20481: 'door_held',
  20992: 'device_online', 20993: 'device_offline',
};

const NAME_RULES = [
  [/FORCED/i, 'door_forced'],
  [/HELD/i, 'door_held'],
  [/DEVICE.*DISCONNECT|DISCONNECTED/i, 'device_offline'],
  [/DEVICE.*CONNECT|^CONNECTED/i, 'device_online'],
  [/VERIFY_SUCCESS|IDENTIFY_SUCCESS|ACCESS_GRANTED/i, 'access_granted'],
  [/VERIFY_FAIL|IDENTIFY_FAIL|ACCESS_DENIED/i, 'access_denied'],
  [/TAMPER|ALARM|FIRE|INTRUSION|DURESS/i, 'alarm'],
];

export function categorize(code, name) {
  const byCode = EVENT_CODE_CATEGORY[Number(code)];
  if (byCode) return byCode;
  if (name) for (const [re, cat] of NAME_RULES) if (re.test(name)) return cat;
  return 'other';
}

/** Convierte un evento crudo de BioStar X al formato interno de OmniGuard. */
export function normalizeEvent(raw) {
  const code = raw?.event_type_id?.code ?? raw?.event_type_id ?? null;
  const name = raw?.event_type_id?.name ?? null;
  return {
    id: String(raw?.id ?? ''),
    datetime: raw?.datetime ?? null,
    code: code == null ? null : String(code),
    name,
    category: categorize(code, name),
    deviceId: raw?.device_id?.id != null ? String(raw.device_id.id) : null,
    deviceName: raw?.device_id?.name ?? null,
    doorId: raw?.door_id?.id != null ? String(raw.door_id.id) : null,
    doorName: raw?.door_id?.name ?? null,
    userId: raw?.user_id?.user_id != null ? String(raw.user_id.user_id) : null,
    userName: raw?.user_id?.name ?? null,
  };
}

// Operador BETWEEN de BioStar (el numero exacto no esta confirmado; el cliente real se puede ajustar aqui).
export const OP_BETWEEN = 3;

const ts = (s) => { const t = Date.parse(s); return Number.isNaN(t) ? 0 : t; };

/** Cursor inicial: desde "ahora" (no importa el historial anterior). */
export function initialCursor(now = new Date()) {
  return { datetime: now.toISOString(), ids: [] };
}

/**
 * Lee los eventos nuevos.
 * @param {object|null} cursor { datetime, ids } con los ids ya vistos en ese instante exacto
 * @param {(query:object)=>Promise<Array|{rows:Array}>} search funcion de busqueda (client.events.search)
 * @returns {Promise<{events:Array, cursor:object}>} eventos normalizados en orden y cursor siguiente
 */
export async function pollEvents(cursor, search, { limit = 200, maxPages = 10, now = () => new Date() } = {}) {
  const cur = cursor?.datetime ? { datetime: cursor.datetime, ids: [...(cursor.ids || [])] } : initialCursor(now());
  const seen = new Set(cur.ids);
  const curTs = ts(cur.datetime);
  const events = [];
  const future = new Date(now().getTime() + 24 * 3600 * 1000).toISOString();
  let offset = 0;
  for (let page = 0; page < maxPages; page++) {
    const res = await search({
      limit, offset,
      conditions: [{ column: 'datetime', operator: OP_BETWEEN, values: [cur.datetime, future] }],
      orders: [{ column: 'datetime', descending: false }, { column: 'id', descending: false }],
    });
    const rows = Array.isArray(res) ? res : res?.rows || [];
    for (const raw of rows) {
      const ev = normalizeEvent(raw);
      if (!ev.id || !ev.datetime) continue;
      const t = ts(ev.datetime);
      if (t < curTs) continue;
      if (t === curTs && seen.has(ev.id)) continue;
      events.push(ev);
    }
    if (rows.length < limit) break;
    offset += limit;
  }
  events.sort((a, b) => ts(a.datetime) - ts(b.datetime) || Number(a.id) - Number(b.id));
  // Sin repetidos dentro del mismo lote (paginacion con offset puede traer un evento dos veces si llegan nuevos).
  const uniq = []; const inBatch = new Set();
  for (const e of events) { const k = e.id + '|' + e.datetime; if (!inBatch.has(k)) { inBatch.add(k); uniq.push(e); } }
  if (!uniq.length) return { events: [], cursor: { datetime: cur.datetime, ids: [...seen] } };
  const lastTs = ts(uniq.at(-1).datetime);
  const lastDatetime = uniq.at(-1).datetime;
  const ids = new Set(lastTs === curTs ? seen : []);
  for (const e of uniq) if (ts(e.datetime) === lastTs) ids.add(e.id);
  return { events: uniq, cursor: { datetime: lastTs === curTs ? cur.datetime : lastDatetime, ids: [...ids] } };
}
