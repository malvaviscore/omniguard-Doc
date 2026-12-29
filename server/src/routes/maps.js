import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express, { Router } from 'express';
import { db, audit, now } from '../db.js';
import { config } from '../config.js';
import { requirePerm } from '../middleware.js';
import { hasPerm } from '../perms.js';
import { emitConfig } from '../realtime.js';
import { canSeeDevice } from './devices.js';
import { detectImage, MAX_IMAGE_BYTES } from '../services/mapImage.js';

// Mapas (planos): imagen en <carpeta de DB_FILE>/maps/<id>-<hash>.<ext> y elementos (dispositivos, cámaras, enlaces a otros mapas)
// posicionados en coordenadas relativas 0..1. La imagen se sube en base64 dentro de un JSON.
const router = Router();

export const mapsDir = () => path.join(path.dirname(config.dbFile), 'maps');
const KINDS = ['device', 'camera', 'map'];
const MAX_ITEMS = 500;
const MAX_NAME = 120;
const MAX_LABEL = 80;
// base64 de 15 MB = ~20 MB. El parser grande vive solo en estas rutas y corre DESPUÉS de autenticación, permisos y licencia
// (ver index.js): nadie sin permiso de escritura puede hacer que el servidor procese un cuerpo de ~21 MB.
const imageJson = express.json({ limit: '21mb' });
const itemsJson = express.json({ limit: '1mb' });

const bad = (res, message, status = 400, error = 'VALIDATION') => res.status(status).json({ error, message });
const notFound = (res) => res.status(404).json({ error: 'NOT_FOUND' });
const parseId = (v) => (/^\d+$/.test(String(v)) ? Number(v) : null);

const getMap = (id) => db.prepare('SELECT * FROM maps WHERE id = ?').get(id);
const shapeMap = (m) => ({
  id: m.id,
  name: m.name,
  imageMime: m.image_mime,
  imageKey: path.basename(m.image_file, path.extname(m.image_file)), // cambia al reemplazar la imagen
  width: m.width,
  height: m.height,
  createdAt: m.created_at,
  updatedAt: m.updated_at,
});

function announce(req, id, action) {
  emitConfig({ module: 'maps', entity: 'map', id, action, by: req.user.username });
}

/** Clasifica un elemento para el usuario: 'ok', 'hidden' (existe pero no lo puede ver) u 'orphan' (la referencia ya no existe). */
function makeClassifier(user) {
  const devices = new Map(db.prepare('SELECT id, name, category, kind, icon FROM devices').all().map((d) => [d.id, d]));
  const cameras = new Map(db.prepare('SELECT id, name, icon_type, ptz_supported, ptz_presets FROM cameras').all().map((c) => [c.id, c]));
  const maps = new Map(db.prepare('SELECT id, name FROM maps').all().map((m) => [m.id, m]));
  const canVideo = hasPerm(user, 'video', 'read');
  return (row) => {
    if (row.kind === 'device') {
      const d = devices.get(row.ref_id);
      if (!d) return { state: 'orphan' };
      return canSeeDevice(user, d) ? { state: 'ok', name: d.name, category: d.category, kind: d.kind, icon: d.icon } : { state: 'hidden' };
    }
    if (row.kind === 'camera') {
      const c = cameras.get(row.ref_id);
      if (!c) return { state: 'orphan' };
      return canVideo ? { state: 'ok', name: c.name, iconType: c.icon_type, ptzSupported: !!c.ptz_supported, ptzPresets: c.ptz_presets == null ? null : !!c.ptz_presets } : { state: 'hidden' };
    }
    const m = maps.get(row.ref_id);
    return m ? { state: 'ok', name: m.name } : { state: 'orphan' };
  };
}

/** Elementos del mapa tal como los ve el usuario (sin ocultos ni huérfanos). */
function visibleItems(user, mapId) {
  const classify = makeClassifier(user);
  const out = [];
  for (const r of db.prepare('SELECT id, kind, ref_id, x, y, rotation, label FROM map_items WHERE map_id = ? ORDER BY id').all(mapId)) {
    const c = classify(r);
    if (c.state !== 'ok') continue;
    out.push({ id: r.id, kind: r.kind, refId: r.ref_id, refName: c.name, refCategory: c.category, refKind: c.kind ?? null, refIcon: c.icon ?? null, refIconType: c.iconType ?? null, refPtzSupported: !!c.ptzSupported, refPtzPresets: c.ptzPresets ?? null, x: r.x, y: r.y, rotation: r.rotation, label: r.label });
  }
  return out;
}

const detail = (user, m) => ({ ...shapeMap(m), items: visibleItems(user, m.id) });

/** Valida y decodifica la imagen del cuerpo. Devuelve { buf, img } o { error: { status, message } }. */
function readImage(body) {
  const b64 = body?.imageBase64;
  if (typeof b64 !== 'string' || b64 === '') return { error: { status: 400, message: 'La imagen del plano es requerida.' } };
  if (b64.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 8)
    return { error: { status: 413, message: 'La imagen supera 15 MB.' } };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { error: { status: 400, message: 'Contenido de imagen inválido.' } };
  const buf = Buffer.from(b64, 'base64');
  if (buf.length === 0) return { error: { status: 400, message: 'La imagen está vacía.' } };
  if (buf.length > MAX_IMAGE_BYTES) return { error: { status: 413, message: 'La imagen supera 15 MB.' } };
  // El formato se decide por el contenido (magic bytes), nunca por la extensión ni por un tipo declarado.
  const img = detectImage(buf);
  if (!img) return { error: { status: 400, message: 'Formato de imagen no soportado: solo PNG, JPG o WebP válidos.' } };
  return { buf, img };
}

const cleanName = (v) => String(v ?? '').trim();

function writeImageFile(id, buf, ext) {
  const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
  const file = `${id}-${hash}.${ext}`;
  fs.mkdirSync(mapsDir(), { recursive: true });
  fs.writeFileSync(path.join(mapsDir(), file), buf);
  return file;
}

function removeImageFile(file) {
  if (!file) return;
  try {
    fs.rmSync(path.join(mapsDir(), path.basename(file)), { force: true });
  } catch {
    /* ignorar */
  }
}

router.get('/', requirePerm('maps', 'read'), (req, res) => {
  res.json(db.prepare('SELECT * FROM maps ORDER BY name COLLATE NOCASE, id').all().map(shapeMap));
});

router.get('/:id', requirePerm('maps', 'read'), (req, res) => {
  const m = getMap(parseId(req.params.id));
  if (!m) return notFound(res);
  res.json(detail(req.user, m));
});

// Imagen del plano: solo con sesión y permiso de lectura de mapas.
router.get('/:id/image', requirePerm('maps', 'read'), (req, res) => {
  const m = getMap(parseId(req.params.id));
  if (!m) return notFound(res);
  const etag = `"${path.basename(m.image_file, path.extname(m.image_file))}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  if (req.headers['if-none-match'] === etag) return res.status(304).end();
  let buf;
  try {
    buf = fs.readFileSync(path.join(mapsDir(), path.basename(m.image_file)));
  } catch {
    return notFound(res);
  }
  res.setHeader('Content-Type', m.image_mime);
  res.setHeader('Content-Length', buf.length);
  res.end(buf);
});

router.post('/', requirePerm('maps', 'write'), imageJson, (req, res) => {
  const name = cleanName(req.body?.name);
  if (!name) return bad(res, 'El nombre es requerido.');
  if (name.length > MAX_NAME) return bad(res, 'Nombre demasiado largo.');
  const r = readImage(req.body);
  if (r.error) return bad(res, r.error.message, r.error.status, r.error.status === 413 ? 'FILE_TOO_LARGE' : 'VALIDATION');
  const t = now();
  const info = db
    .prepare(`INSERT INTO maps(name, image_file, image_mime, width, height, created_at, updated_at) VALUES (?,?,?,?,?,?,?)`)
    .run(name, '', r.img.mime, r.img.width, r.img.height, t, t);
  const id = Number(info.lastInsertRowid);
  try {
    const file = writeImageFile(id, r.buf, r.img.ext);
    db.prepare('UPDATE maps SET image_file = ? WHERE id = ?').run(file, id);
  } catch (e) {
    db.prepare('DELETE FROM maps WHERE id = ?').run(id);
    console.error('[maps] no se pudo guardar la imagen:', e.message);
    return res.status(500).json({ error: 'INTERNAL', message: 'No se pudo guardar la imagen.' });
  }
  audit(req.user.id, 'map_created', { id, name, mime: r.img.mime, width: r.img.width, height: r.img.height, size: r.buf.length });
  announce(req, id, 'created');
  res.status(201).json(detail(req.user, getMap(id)));
});

router.put('/:id', requirePerm('maps', 'write'), imageJson, (req, res) => {
  const cur = getMap(parseId(req.params.id));
  if (!cur) return notFound(res);
  const hasName = req.body?.name !== undefined;
  const hasImage = req.body?.imageBase64 !== undefined;
  if (!hasName && !hasImage) return bad(res, 'Indique un nombre y/o una imagen nueva.');
  let name = cur.name;
  if (hasName) {
    name = cleanName(req.body.name);
    if (!name) return bad(res, 'El nombre es requerido.');
    if (name.length > MAX_NAME) return bad(res, 'Nombre demasiado largo.');
  }
  let r = null;
  if (hasImage) {
    r = readImage(req.body);
    if (r.error) return bad(res, r.error.message, r.error.status, r.error.status === 413 ? 'FILE_TOO_LARGE' : 'VALIDATION');
  }
  let file = cur.image_file;
  if (r) {
    try {
      file = writeImageFile(cur.id, r.buf, r.img.ext);
    } catch (e) {
      console.error('[maps] no se pudo guardar la imagen:', e.message);
      return res.status(500).json({ error: 'INTERNAL', message: 'No se pudo guardar la imagen.' });
    }
  }
  db.prepare('UPDATE maps SET name = ?, image_file = ?, image_mime = ?, width = ?, height = ?, updated_at = ? WHERE id = ?').run(
    name, file, r ? r.img.mime : cur.image_mime, r ? r.img.width : cur.width, r ? r.img.height : cur.height, now(), cur.id
  );
  if (r && file !== cur.image_file) removeImageFile(cur.image_file);
  audit(req.user.id, 'map_updated', {
    id: cur.id,
    name,
    renamed: name !== cur.name,
    imageReplaced: !!r,
    ...(r ? { mime: r.img.mime, width: r.img.width, height: r.img.height, size: r.buf.length } : {}),
  });
  announce(req, cur.id, 'updated');
  res.json(detail(req.user, getMap(cur.id)));
});

router.delete('/:id', requirePerm('maps', 'write'), (req, res) => {
  const cur = getMap(parseId(req.params.id));
  if (!cur) return notFound(res);
  db.transaction(() => {
    db.prepare('DELETE FROM maps WHERE id = ?').run(cur.id); // los elementos del mapa se borran en cascada
    db.prepare(`DELETE FROM map_items WHERE kind = 'map' AND ref_id = ?`).run(cur.id); // enlaces desde otros mapas
  })();
  removeImageFile(cur.image_file);
  audit(req.user.id, 'map_deleted', { id: cur.id, name: cur.name });
  announce(req, cur.id, 'deleted');
  res.json({ ok: true });
});

// Reemplaza TODOS los elementos visibles para el usuario. Los elementos que el usuario no puede ver
// (p. ej. cámaras sin permiso de video) se conservan intactos.
router.put('/:id/items', requirePerm('maps', 'write'), itemsJson, (req, res) => {
  const cur = getMap(parseId(req.params.id));
  if (!cur) return notFound(res);
  const list = req.body?.items;
  if (!Array.isArray(list)) return bad(res, 'Se requiere items (lista).');
  if (list.length > MAX_ITEMS) return bad(res, `Máximo ${MAX_ITEMS} elementos por mapa.`);
  const classify = makeClassifier(req.user);
  const clean = [];
  for (const [i, it] of list.entries()) {
    const at = `Elemento ${i + 1}`;
    if (!it || typeof it !== 'object') return bad(res, `${at}: inválido.`);
    if (!KINDS.includes(it.kind)) return bad(res, `${at}: tipo inválido (device, camera o map).`);
    const refId = typeof it.refId === 'number' ? it.refId : NaN;
    if (!Number.isInteger(refId) || refId < 1) return bad(res, `${at}: referencia inválida.`);
    if (it.kind === 'map' && refId === cur.id) return bad(res, `${at}: un mapa no puede enlazarse a sí mismo.`);
    if (classify({ kind: it.kind, ref_id: refId }).state !== 'ok') return bad(res, `${at}: la referencia no existe.`);
    const { x, y } = it;
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1)
      return bad(res, `${at}: x e y deben estar entre 0 y 1.`);
    const rotation = it.rotation === undefined || it.rotation === null ? 0 : it.rotation;
    if (typeof rotation !== 'number' || !Number.isInteger(rotation) || rotation < 0 || rotation > 359)
      return bad(res, `${at}: la rotación debe ser un entero entre 0 y 359.`);
    let label = null;
    if (it.label !== undefined && it.label !== null) {
      if (typeof it.label !== 'string') return bad(res, `${at}: etiqueta inválida.`);
      label = it.label.trim() || null;
      if (label && label.length > MAX_LABEL) return bad(res, `${at}: etiqueta demasiado larga (máx. ${MAX_LABEL}).`);
    }
    clean.push({ kind: it.kind, refId, x, y, rotation, label });
  }
  let removed = 0;
  db.transaction(() => {
    const del = db.prepare('DELETE FROM map_items WHERE id = ?');
    for (const r of db.prepare('SELECT id, kind, ref_id FROM map_items WHERE map_id = ?').all(cur.id)) {
      if (classify(r).state !== 'hidden') {
        del.run(r.id);
        removed += 1;
      }
    }
    const ins = db.prepare('INSERT INTO map_items(map_id, kind, ref_id, x, y, rotation, label) VALUES (?,?,?,?,?,?,?)');
    for (const c of clean) ins.run(cur.id, c.kind, c.refId, c.x, c.y, c.rotation, c.label);
    db.prepare('UPDATE maps SET updated_at = ? WHERE id = ?').run(now(), cur.id);
  })();
  audit(req.user.id, 'map_items_updated', { id: cur.id, name: cur.name, items: clean.length, removed });
  announce(req, cur.id, 'updated');
  res.json(detail(req.user, getMap(cur.id)));
});

export default router;
