import { db } from '../db.js';
import { emitConfig } from '../realtime.js';

/**
 * Limpia los elementos de mapas que apuntan a algo que se borró (dispositivo, cámara o mapa) y avisa
 * a los mapas afectados (config:changed 'maps'). Las respuestas de la API ya omiten referencias huérfanas;
 * esto solo evita acumular filas.
 */
export function purgeMapRefs(kind, refId, by = null) {
  const maps = db.prepare('SELECT DISTINCT map_id AS id FROM map_items WHERE kind = ? AND ref_id = ?').all(kind, refId);
  if (!maps.length) return;
  db.prepare('DELETE FROM map_items WHERE kind = ? AND ref_id = ?').run(kind, refId);
  for (const m of maps) emitConfig({ module: 'maps', entity: 'map', id: m.id, action: 'updated', by });
}
