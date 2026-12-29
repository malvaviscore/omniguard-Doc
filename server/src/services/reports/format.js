// Formato de fechas (hora de Chile), duraciones y CSV para los informes. Sin dependencias.

export const TZ = 'America/Santiago';

const partsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

/** Partes de calendario de un instante en hora de Chile: { y, m, d, h, mi, s } (números). */
export function chileParts(input) {
  const t = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(t.getTime())) return null;
  const o = {};
  for (const p of partsFmt.formatToParts(t)) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return { y: o.year, m: o.month, d: o.day, h: o.hour % 24, mi: o.minute, s: o.second };
}

const p2 = (n) => String(n).padStart(2, '0');

/** ISO (UTC) -> "dd-mm-aaaa HH:MM:SS" en hora de Chile. Vacío si no hay fecha válida. */
export function fmtChile(input) {
  if (input == null || input === '') return '';
  const p = chileParts(input);
  return p ? `${p2(p.d)}-${p2(p.m)}-${p.y} ${p2(p.h)}:${p2(p.mi)}:${p2(p.s)}` : '';
}

/** "2026-12-15" -> "15-12-2026" (si no tiene ese formato, devuelve el texto tal cual). */
export function fmtDateOnly(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ''));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(v ?? '');
}

/** Sello para nombres de archivo: aaaammdd-hhmm (hora de Chile). */
export function fileStamp(date = new Date()) {
  const p = chileParts(date);
  return `${p.y}${p2(p.m)}${p2(p.d)}-${p2(p.h)}${p2(p.mi)}`;
}

/** Fecha de hoy (aaaa-mm-dd) en hora de Chile. */
export function chileToday(date = new Date()) {
  const p = chileParts(date);
  return `${p.y}-${p2(p.m)}-${p2(p.d)}`;
}

const tzOffsetMs = (ms) => {
  const p = chileParts(new Date(ms));
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
};

/** Hora local de Chile (y,m,d,h,mi,s) -> instante UTC en ms. */
export function chileToUtcMs(y, m, d, h = 0, mi = 0, s = 0) {
  const guess = Date.UTC(y, m - 1, d, h, mi, s);
  let ms = guess - tzOffsetMs(guess);
  ms = guess - tzOffsetMs(ms);
  return ms;
}

/**
 * Convierte un filtro de fecha en ISO UTC. "aaaa-mm-dd" = ese día en hora de Chile (inicio, o fin del día si endOfDay);
 * un ISO completo se respeta. Devuelve null si no es válido.
 */
export function parseBound(v, endOfDay = false) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (new Date(Date.UTC(y, mo - 1, d)).getUTCMonth() !== mo - 1) return null;
    return new Date(endOfDay ? chileToUtcMs(y, mo, d, 23, 59, 59) + 999 : chileToUtcMs(y, mo, d)).toISOString();
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/** Milisegundos -> "2 min 10 s", "45 s", "1 h 5 min", "2 d 3 h". */
export function fmtDuration(ms) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '';
  const total = Math.round(ms / 1000);
  if (total < 1) return '0 s';
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const mi = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d) return `${d} d${h ? ` ${h} h` : ''}${!h && mi ? ` ${mi} min` : ''}`;
  if (h) return `${h} h${mi ? ` ${mi} min` : ''}${!mi && s ? ` ${s} s` : ''}`;
  if (mi) return `${mi} min${s ? ` ${s} s` : ''}`;
  return `${s} s`;
}

/** Bytes -> "12,3 MB". */
export function fmtBytes(n) {
  if (!Number.isFinite(n)) return '';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(1).replace('.', ',')} ${u[i]}`;
}

// ---------------- CSV ----------------

/** Antepone ' a las celdas de texto que un programa de planillas interpretaría como fórmula (= + - @). */
export function csvSafe(v) {
  if (v == null) return '';
  if (typeof v === 'number') return String(v);
  const s = String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/** Celda CSV (separador ';'): comillas si contiene ; " o saltos de línea, y las comillas se duplican. */
export function csvCell(v) {
  const s = csvSafe(v);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * CSV UTF-8 con BOM, separador ';' y CRLF. `preamble`: filas previas (arreglos de celdas) seguidas de una línea en blanco.
 */
export function toCsv(columns, rows, preamble = []) {
  const lines = [];
  for (const r of preamble) lines.push(r.map(csvCell).join(';'));
  if (preamble.length) lines.push('');
  lines.push(columns.map((c) => csvCell(c.label)).join(';'));
  for (const row of rows) lines.push(columns.map((c) => csvCell(row[c.key])).join(';'));
  return `﻿${lines.join('\r\n')}\r\n`;
}
