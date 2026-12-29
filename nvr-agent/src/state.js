import fs from 'node:fs';
import path from 'node:path';

// Estado persistente del agente: las cámaras que el central le asignó (para volver a configurar MediaMTX tras un reinicio sin
// esperar al central) y las que ya quitó pero aún tienen grabaciones por vencer. Incluye las URL RTSP con credenciales:
// el archivo vive en la carpeta de datos del NVR (acceso restringido por el instalador) y nunca se registra en logs.

export class State {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'state.json');
    this.paths = {}; // cam<id> -> { source, record, retentionDays, alwaysOn, transport? } (sin transport = TCP)
    this.removed = {}; // cam<id> -> { retentionDays, removedAt }
    this.load();
  }

  load() {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.paths = j.paths ?? {};
      this.removed = j.removed ?? {};
    } catch {
      /* primer arranque o archivo dañado */
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ paths: this.paths, removed: this.removed }), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  set(name, desc) {
    this.paths[name] = { source: desc.source, record: !!desc.record, retentionDays: desc.retentionDays, alwaysOn: !!desc.alwaysOn, ...(desc.transport === 'udp' ? { transport: 'udp' } : {}) };
    delete this.removed[name];
    this.save();
  }

  remove(name) {
    const cur = this.paths[name];
    if (cur) {
      delete this.paths[name];
      // Lo ya grabado queda en disco hasta vencer: el barrido lo limpia con la retención que tenía. Se anota siempre
      // (aunque ahora no grabe puede tener archivos); el barrido descarta la anotación si no queda nada.
      this.removed[name] = { retentionDays: cur.retentionDays, removedAt: new Date().toISOString() };
      this.save();
    }
  }
}

/**
 * Barrido de retención (red de seguridad: MediaMTX borra solo mientras la path existe; al quitarla quedarían archivos).
 * Borra los .mp4 más viejos que la retención de cada carpeta cam<id> (con un día de margen para las paths activas).
 * Devuelve la cantidad de archivos borrados.
 */
export function sweepRetention(recordingsDir, state, now = Date.now()) {
  let deleted = 0;
  let names;
  try {
    names = fs.readdirSync(recordingsDir, { withFileTypes: true }).filter((e) => e.isDirectory() && /^cam\d+s?$/.test(e.name)).map((e) => e.name);
  } catch {
    return 0;
  }
  for (const name of names) {
    const active = state.paths[name];
    const gone = state.removed[name];
    const days = active ? (Number(active.retentionDays) || 15) + 1 : gone ? Number(gone.retentionDays) || 15 : null;
    if (days == null) continue; // carpeta desconocida: no se toca
    const limit = now - days * 86_400_000;
    const dir = path.join(recordingsDir, name);
    let left = 0;
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      try {
        const st = fs.statSync(full);
        if (st.isFile() && st.mtimeMs < limit) {
          fs.rmSync(full, { force: true });
          deleted++;
        } else left++;
      } catch {
        /* desapareció */
      }
    }
    if (left === 0 && gone) {
      fs.rmSync(dir, { recursive: true, force: true });
      delete state.removed[name];
      state.save();
    }
  }
  // Anotaciones sin carpeta (la cámara quitada nunca grabó): se descartan.
  for (const name of Object.keys(state.removed)) {
    if (!names.includes(name) && !fs.existsSync(path.join(recordingsDir, name))) {
      delete state.removed[name];
      state.save();
    }
  }
  return deleted;
}
