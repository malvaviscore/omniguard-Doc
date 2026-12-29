// Exportación/importación de protocolos en CSV (UNA tabla con columna `kind`).
//
// Columnas (cabecera obligatoria, en este orden al exportar; al importar se leen por nombre):
//   kind,key,type,text,required,priority,x,y,config_json,from,to,branch
//   kind = meta -> una fila: text = nombre del protocolo, config_json = {"description":"..."}
//   kind = node -> key,type,text,required (1/0),priority (solo nodos de prioridad),x,y,config_json (JSON de la config del nodo)
//   kind = edge -> from,to,branch (branch vacío = salida única)
// Codificación UTF-8, separador coma, comillas dobles para campos con comas/comillas/saltos de línea, filas terminadas en CRLF.
// Anti-inyección de fórmulas: al exportar, toda celda de texto que empiece con = + - @ (o tab/CR) se prefija con ' ; al importar,
// ese apóstrofo se quita.
export const CSV_COLUMNS = ['kind', 'key', 'type', 'text', 'required', 'priority', 'x', 'y', 'config_json', 'from', 'to', 'branch'];
const DANGEROUS = /^[=+\-@\t\r]/;
const ESCAPED = /^'[=+\-@\t\r]/;

const safe = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return DANGEROUS.test(s) ? `'${s}` : s;
};
const quote = (s) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const line = (cells) => cells.map((c) => quote(safe(c))).join(',');

/** Protocolo ({name, description, nodes, edges}) -> texto CSV. */
export function protocolToCsv(p) {
  const rows = [CSV_COLUMNS.join(',')];
  rows.push(line(['meta', '', '', p.name, '', '', '', '', JSON.stringify({ description: p.description ?? '' }), '', '', '']));
  for (const n of p.nodes)
    rows.push(line(['node', n.key, n.type, n.text, n.required ? 1 : 0, n.priority ?? '', n.x ?? 0, n.y ?? 0, JSON.stringify(n.config ?? {}), '', '', '']));
  for (const e of p.edges) rows.push(line(['edge', '', '', '', '', '', '', '', '', e.from, e.to, e.branch ?? '']));
  return `${rows.join('\r\n')}\r\n`;
}

/** Parser CSV (RFC 4180). Devuelve filas de celdas; omite filas totalmente vacías. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const endRow = () => {
    row.push(cell);
    cell = '';
    if (row.some((c) => c !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') (cell += '"', i++);
        else q = false;
      } else cell += c;
    } else if (c === '"' && cell === '') q = true;
    else if (c === ',') (row.push(cell), (cell = ''));
    else if (c === '\n') endRow();
    else if (c === '\r') {
      if (s[i + 1] === '\n') i++;
      endRow();
    } else cell += c;
  }
  if (q) throw new Error('Comillas sin cerrar.');
  if (cell !== '' || row.length) endRow();
  return rows;
}

const unsafe = (v) => (ESCAPED.test(v) ? v.slice(1) : v);

/** Texto CSV -> { name, description, nodes, edges } (sin validar el grafo) o { error } con la fila problemática. */
export function csvToProtocol(text) {
  let rows;
  try {
    rows = parseCsv(text);
  } catch (e) {
    return { error: `CSV inválido: ${e.message}` };
  }
  if (!rows.length) return { error: 'El CSV está vacío.' };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const idx = Object.fromEntries(CSV_COLUMNS.map((c) => [c, head.indexOf(c)]));
  if (idx.kind < 0) return { error: 'Falta la columna «kind» en la cabecera del CSV.' };
  const cell = (r, c) => (idx[c] >= 0 && idx[c] < r.length ? unsafe(r[idx[c]]) : '');
  let name = '';
  let description = '';
  const nodes = [];
  const edges = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const where = `Fila ${i + 1}`;
    const kind = cell(r, 'kind').trim().toLowerCase();
    if (kind === 'meta') {
      name = cell(r, 'text').trim();
      const cj = cell(r, 'config_json').trim();
      if (cj) {
        try {
          description = String(JSON.parse(cj)?.description ?? '');
        } catch {
          return { error: `${where}: config_json de la fila meta no es JSON válido.` };
        }
      }
    } else if (kind === 'node') {
      const cj = cell(r, 'config_json').trim();
      let config = {};
      if (cj) {
        try {
          config = JSON.parse(cj);
        } catch {
          return { error: `${where}: config_json del nodo «${cell(r, 'key')}» no es JSON válido.` };
        }
      }
      const pr = cell(r, 'priority').trim();
      const n = { key: cell(r, 'key').trim(), type: cell(r, 'type').trim(), text: cell(r, 'text'), required: ['1', 'true', 'si', 'sí', 'yes'].includes(cell(r, 'required').trim().toLowerCase()), config };
      if (pr !== '') n.priority = Number(pr);
      const x = cell(r, 'x').trim();
      const y = cell(r, 'y').trim();
      if (x !== '') n.x = Number(x);
      if (y !== '') n.y = Number(y);
      nodes.push(n);
    } else if (kind === 'edge') {
      const b = cell(r, 'branch').trim();
      edges.push({ from: cell(r, 'from').trim(), to: cell(r, 'to').trim(), branch: b === '' ? null : b });
    } else return { error: `${where}: «kind» inválido (meta, node o edge).` };
  }
  return { name, description, nodes, edges };
}
