// Informes (módulo 'reports'): GET /api/reports/:type?format=json|csv|pdf + filtros. Cada consulta queda auditada.
import { Router } from 'express';
import { db, audit } from '../db.js';
import { requirePerm } from '../middleware.js';
import { KNOWN_ACTIONS, ACTION_TEXT } from '../auditText.js';
import { REPORTS, BadFilter, MAX_PREVIEW, MAX_EXPORT, cleanFilters } from '../services/reports/definitions.js';
import { toCsv, fmtChile, fileStamp } from '../services/reports/format.js';
import { buildPdf, normalizePalette } from '../services/reports/pdf.js';

const router = Router();
router.use(requirePerm('reports', 'read'));

const FORMATS = ['json', 'csv', 'pdf'];

// Datos para los filtros de la pantalla (listas de dispositivos, empresas, etc.), sin exigir permisos de otros módulos.
router.get('/options', (req, res) => {
  res.json({
    types: Object.entries(REPORTS).map(([type, d]) => ({ type, title: d.title, filters: d.filterKeys, note: d.note ?? null })),
    devices: db.prepare('SELECT id, name, category, group_id AS groupId FROM devices ORDER BY name COLLATE NOCASE').all(),
    groups: db.prepare('SELECT id, name FROM device_groups ORDER BY sort_order, name COLLATE NOCASE').all(),
    companies: db.prepare('SELECT id, name FROM companies ORDER BY name COLLATE NOCASE').all(),
    roles: db.prepare('SELECT name FROM roles ORDER BY id').all().map((r) => r.name),
    users: db.prepare('SELECT id, username FROM users ORDER BY username COLLATE NOCASE').all(),
    alarms: db.prepare('SELECT id, name FROM alarms ORDER BY name COLLATE NOCASE').all(),
    actions: KNOWN_ACTIONS.map((a) => ({ value: a, label: ACTION_TEXT[a] })).sort((a, b) => a.label.localeCompare(b.label, 'es')),
  });
});

router.get('/:type', async (req, res) => {
  const def = Object.hasOwn(REPORTS, req.params.type) ? REPORTS[req.params.type] : null;
  if (!def) return res.status(404).json({ error: 'NOT_FOUND', message: 'Informe inexistente.' });
  const format = String(req.query.format ?? 'json');
  if (!FORMATS.includes(format)) return res.status(400).json({ error: 'VALIDATION', message: 'Formato inválido (json, csv o pdf).' });
  const limit = String(req.query.preview) === '1' ? MAX_PREVIEW : MAX_EXPORT;
  const filters = cleanFilters(def, req.query);
  try {
    const out = await def.run(filters, { limit });
    const described = def.describe(filters);
    const summaryText = described.map((i) => (i.label === 'Período' ? i.value : `${i.label}: ${i.value}`)).join('; ');
    audit(req.user.id, 'report_export', { type: req.params.type, format, filters, summary: summaryText });
    res.set('Cache-Control', 'no-store');
    const base = `informe-${req.params.type}-${fileStamp()}`;
    if (format === 'json') {
      return res.json({
        type: req.params.type, title: def.title, columns: def.columns, rows: out.rows, total: out.total, truncated: out.truncated,
        filters: described, ...(out.summary ? { summary: out.summary } : {}), ...(out.note ?? def.note ? { note: out.note ?? def.note } : {}),
      });
    }
    if (format === 'csv') {
      const pre = out.summary ? out.summary.map((s) => [s.label, s.value]) : [];
      res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${base}.csv"` });
      return res.send(toCsv(def.columns, out.rows, pre));
    }
    const pdf = await buildPdf({
      type: req.params.type, title: def.title, filters: described, issuedAt: fmtChile(new Date()), issuedBy: req.user.username, columns: def.columns, rows: out.rows,
      summary: out.summary ?? null, total: out.total, truncated: out.truncated, note: out.note ?? def.note ?? null,
      palette: normalizePalette(req.query.palette),
    });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${base}.pdf"`, 'Content-Length': String(pdf.length) });
    return res.end(pdf);
  } catch (e) {
    if (e instanceof BadFilter) return res.status(400).json({ error: 'VALIDATION', message: e.message });
    console.error('[reports]', e);
    return res.status(500).json({ error: 'INTERNAL', message: 'No se pudo generar el informe.' });
  }
});

export default router;
