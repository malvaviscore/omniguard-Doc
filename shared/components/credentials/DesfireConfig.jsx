import { useCallback, useEffect, useState } from 'react';
import { api } from '@app/api.js';
import { useConfigSync } from '../useConfigSync.jsx';
import { Modal } from './common.jsx';

const KEY_LEN = { DES: 8, '2K3DES': 16, '3K3DES': 24, AES: 16 };
const SLOT_LABEL = {
  piccCurrent: 'Clave maestra PICC actual (la que tiene hoy la tarjeta)',
  piccNew: 'Clave maestra PICC nueva',
  appMaster: 'Clave maestra de la aplicación (clave 0)',
  read: 'Clave de lectura (clave 1)',
  write: 'Clave de escritura (clave 2)',
};
const NEW_PROFILE = {
  id: null, name: '', target: 'EV1', siteCode: 1,
  picc: { currentType: 'DES', currentVersion: 0, newType: 'AES', newVersion: 1, changeKey: true, randomUid: false, settings: { allowChangeMaster: true, freeDirList: false, freeCreateDelete: false, configChangeable: true } },
  app: { aid: 'F51234', isoFid: '', dfName: '', keyCount: 3, diversify: true, systemId: '4F4D4E49434F4E54524F4C', versions: { appMaster: 1, read: 1, write: 1 }, settings: { allowChangeMaster: true, freeDirList: false, freeCreateDelete: false, configChangeable: true, changeKeyAccess: 0 } },
  file: { no: 1, type: 'standard', comm: 'full', access: { read: 1, write: 2, rw: 2, change: 0 } },
  keys: {},
};
const clone = (o) => JSON.parse(JSON.stringify(o));
const toDraft = (p) => {
  const d = clone(p);
  d.app.isoFid = p.app.isoFid ? p.app.isoFid.toString(16).toUpperCase().padStart(4, '0') : '';
  d.app.dfName = p.app.dfName ?? '';
  d.keyOps = {};
  return d;
};

// Instantánea normalizada de los campos editables (para detectar cambios sin guardar).
const snap = (d) => JSON.stringify({
  name: d.name ?? '', target: d.target, siteCode: Number(d.siteCode), picc: d.picc,
  app: { ...d.app, isoFid: d.app.isoFid || '', dfName: d.app.dfName || '', keyCount: Number(d.app.keyCount) },
  file: { ...d.file, no: Number(d.file.no) },
});

function KeyField({ slot, draft, setDraft, type, version, onVersion, isNew, onReveal, canReveal, allowGenerate = true }) {
  const op = draft.keyOps?.[slot] ?? { mode: isNew && slot !== 'piccCurrent' ? 'generate' : 'keep', hex: '' };
  const setOp = (o) => setDraft({ ...draft, keyOps: { ...draft.keyOps, [slot]: o } });
  const len = KEY_LEN[type] ?? 16;
  return (
    <div className="cred-key">
      <div className="lbl">{SLOT_LABEL[slot]} <span className="muted small">({type})</span></div>
      <div className="cred-key-row">
        {op.mode === 'keep' && <span className="cred-key-state">{isNew ? 'Valores de fábrica (ceros)' : '●●●● configurada'}</span>}
        {op.mode === 'generate' && <span className="cred-key-state warn">Se generará una clave aleatoria al guardar</span>}
        {op.mode === 'manual' && (
          <input className="mono" placeholder={`${len * 2} dígitos hexadecimales`} maxLength={len * 2 + 8} value={op.hex} autoComplete="off" spellCheck={false}
            onChange={(e) => setOp({ mode: 'manual', hex: e.target.value.replace(/[^0-9a-fA-F\s]/g, '') })} />
        )}
        <label className="cred-ver">Versión
          <input type="number" min="0" max="255" value={version} onChange={(e) => onVersion(Number(e.target.value))} />
        </label>
        {allowGenerate && <button type="button" className="btn small" onClick={() => setOp({ mode: 'generate', hex: '' })}>Generar aleatoria</button>}
        <button type="button" className="btn small" onClick={() => setOp({ mode: 'manual', hex: '' })}>Ingresar</button>
        {op.mode !== 'keep' && <button type="button" className="btn small flat" onClick={() => setOp({ mode: 'keep', hex: '' })}>Deshacer</button>}
        {!isNew && canReveal && <button type="button" className="btn small" onClick={() => onReveal(slot)}>Revelar…</button>}
      </div>
    </div>
  );
}

function Check({ label, value, onChange, disabled }) {
  return <label className="check"><input type="checkbox" disabled={disabled} checked={!!value} onChange={(e) => onChange(e.target.checked)} /> {label}</label>;
}

export default function DesfireConfig({ isAdmin }) {
  const [profiles, setProfiles] = useState([]);
  const [selId, setSelId] = useState(null);
  const [draft, setDraft] = useState(null);
  const [msg, setMsg] = useState(null);
  const [reveal, setReveal] = useState(null);
  const [backup, setBackup] = useState(null);
  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 7000);
  };

  const reload = useCallback(() => api.get('/api/credentials/desfire-profiles').then(setProfiles).catch(() => {}), []);
  useEffect(() => { reload(); }, [reload]);
  useConfigSync('credentials', reload, { entity: ['desfire-profile'] });

  const isNew = draft && draft.id === null;
  // Cambios sin guardar: borrador distinto del perfil cargado, o con operaciones de clave pendientes.
  const loaded = draft && !isNew ? profiles.find((p) => p.id === draft.id) : null;
  const dirty = !!draft && isAdmin && (
    Object.keys(draft.keyOps ?? {}).length > 0
    || (isNew ? snap(draft) !== snap(NEW_PROFILE) : !loaded || snap(draft) !== snap(toDraft(loaded)))
  );
  const confirmDiscard = () => !dirty || window.confirm('Hay cambios sin guardar. ¿Descartarlos?');
  const select = (p) => { if (!confirmDiscard()) return; setSelId(p.id); setDraft(toDraft(p)); setMsg(null); };
  const add = () => { if (!confirmDiscard()) return; setSelId(null); setDraft({ ...clone(NEW_PROFILE), keyOps: {} }); setMsg(null); };
  const discard = () => {
    if (!confirmDiscard()) return;
    if (isNew) { setDraft(null); return; }
    const p = profiles.find((x) => x.id === draft.id);
    if (p) { setDraft(toDraft(p)); setMsg(null); } else setDraft(null);
  };

  const set = (path, value) => {
    const d = clone(draft);
    let o = d;
    const keys = path.split('.');
    for (const k of keys.slice(0, -1)) o = o[k];
    o[keys.at(-1)] = value;
    // coherencia al cambiar el tipo de clave
    if (path === 'picc.newType') d.keyOps = { ...d.keyOps, piccNew: { mode: 'generate', hex: '' } };
    if (path === 'picc.currentType') d.keyOps = { ...d.keyOps, piccCurrent: { mode: 'manual', hex: '00'.repeat(KEY_LEN[value]) } };
    setDraft(d);
  };

  async function save() {
    const keys = {};
    for (const [slot, op] of Object.entries(draft.keyOps ?? {})) {
      if (op.mode === 'generate') keys[slot] = { generate: true };
      else if (op.mode === 'manual') {
        if (!op.hex.replace(/\s+/g, '')) return flash('error', `Ingrese la clave (${slot}) o deshaga el cambio.`);
        keys[slot] = { hex: op.hex };
      }
    }
    const body = {
      name: draft.name, target: draft.target, siteCode: Number(draft.siteCode),
      picc: draft.picc,
      app: { ...draft.app, isoFid: draft.app.isoFid || null, dfName: draft.app.dfName || null, keyCount: Number(draft.app.keyCount) },
      file: { ...draft.file, no: Number(draft.file.no), comm: 'full' },
      keys,
    };
    // Solo se pide confirmación si cambia una clave real de la tarjeta (no la clave PICC actual de fábrica ni su tipo).
    const realKeyChange = ['piccNew', 'appMaster', 'read', 'write'].some((s) => keys[s]) || (loaded && loaded.picc?.newType !== draft.picc.newType);
    if (!isNew && realKeyChange && !window.confirm('Cambiar claves de un perfil con tarjetas ya grabadas: las tarjetas existentes conservan las claves anteriores (se guardan por revisión y se actualizan al regrabarlas). Si pierde las claves, esas tarjetas quedan irrecuperables. ¿Continuar?')) return;
    try {
      const saved = isNew ? await api.post('/api/credentials/desfire-profiles', body) : await api.put(`/api/credentials/desfire-profiles/${draft.id}`, body);
      await reload();
      setSelId(saved.id);
      setDraft(toDraft(saved));
      flash('ok', isNew ? 'Perfil creado. Haga un respaldo de las claves ahora (Respaldo de claves).' : 'Perfil guardado.');
    } catch (e) { flash('error', e.message); }
  }
  async function activate() {
    try { await api.post(`/api/credentials/desfire-profiles/${draft.id}/activate`, {}); await reload(); flash('ok', 'Perfil activo: se usará en las próximas grabaciones.'); } catch (e) { flash('error', e.message); }
  }
  async function remove() {
    if (!window.confirm(`¿Eliminar el perfil "${draft.name}"? Se pierden sus claves definitivamente.`)) return;
    try { await api.del(`/api/credentials/desfire-profiles/${draft.id}`); await reload(); setDraft(null); setSelId(null); } catch (e) { flash('error', e.message); }
  }

  const ro = !isAdmin;
  const active = profiles.find((p) => p.active);

  return (
    <div className="cred-desfire">
      <aside className="cred-prof-list">
        <div className="tree-head">Perfiles DESFire</div>
        <ul>
          {profiles.map((p) => (
            <li key={p.id} className={p.id === selId ? 'sel' : ''} onClick={() => select(p)}>
              {p.name} {p.active && <span className="cred-badge st-active">Activo</span>}
              <div className="muted small">{p.target} · AID {p.app.aid} · rev. {p.revision}</div>
            </li>
          ))}
          {profiles.length === 0 && <li className="muted empty">Sin perfiles{isAdmin ? ': cree el primero.' : '.'}</li>}
        </ul>
        {isAdmin && (
          <div className="cred-prof-actions">
            <button className="btn" onClick={add}>Nuevo perfil</button>
            <button className="btn" onClick={() => setBackup('export')}>Respaldo de claves…</button>
            <button className="btn" onClick={() => setBackup('import')}>Importar respaldo…</button>
          </div>
        )}
      </aside>
      <section className="cred-prof-form">
        {!isAdmin && <div className="msg warn">Solo un Administrador puede ver y modificar la configuración DESFire (las claves nunca se muestran).</div>}
        {msg && (!draft || ro) && <div className={`msg ${msg.kind}`}>{msg.text}</div>}
        {!draft ? <div className="muted pad">{active ? `Perfil activo: ${active.name}.` : 'No hay perfil activo: no se pueden grabar tarjetas.'} Seleccione un perfil.</div> : (
          <div className="form wide">
            <div className="msg warn small">
              <b>Importante:</b> si pierde las claves, las tarjetas ya grabadas quedan irrecuperables. Haga un respaldo cifrado (Respaldo de claves…) y guárdelo fuera de este servidor.
              Cambiar las claves de un perfil activo solo afecta a las próximas grabaciones; las tarjetas existentes conservan las claves de la revisión con que se grabaron.
            </div>
            <fieldset disabled={ro} className="cred-fieldset">
              <legend>General</legend>
              <div className="cred-grid">
                <label>Nombre<input value={draft.name} maxLength={80} onChange={(e) => set('name', e.target.value)} /></label>
                <label>Tarjeta objetivo
                  <select value={draft.target} onChange={(e) => set('target', e.target.value)}><option>EV1</option><option>EV2</option><option>EV3</option></select>
                </label>
                <label>Código de sitio (0-65535)<input type="number" min="0" max="65535" value={draft.siteCode} onChange={(e) => set('siteCode', e.target.value)} /></label>
              </div>
            </fieldset>

            <fieldset disabled={ro} className="cred-fieldset">
              <legend>PICC (tarjeta)</legend>
              <div className="cred-grid">
                <label>Tipo de la clave actual
                  <select value={draft.picc.currentType} onChange={(e) => set('picc.currentType', e.target.value)}>
                    <option value="DES">DES (fábrica, todas las DESFire)</option><option value="2K3DES">2K3DES</option><option value="3K3DES">3K3DES</option><option value="AES">AES-128</option>
                  </select>
                  <span className="muted small">Las tarjetas DESFire EV1, EV2 y EV3 nuevas traen la clave maestra DES en ceros. Cámbiela solo si sus tarjetas ya fueron personalizadas por otro sistema.</span>
                </label>
                <Check label="Cambiar la clave maestra PICC al grabar" value={draft.picc.changeKey} onChange={(v) => set('picc.changeKey', v)} />
              </div>
              <KeyField slot="piccCurrent" draft={draft} setDraft={setDraft} type={draft.picc.currentType} version={draft.picc.currentVersion} onVersion={(v) => set('picc.currentVersion', v)} isNew={isNew} onReveal={setReveal} canReveal={isAdmin} allowGenerate={false} />
              {draft.picc.changeKey && (
                <>
                  <label>Tipo de la nueva clave
                    <select value={draft.picc.newType} onChange={(e) => set('picc.newType', e.target.value)}><option value="AES">AES-128</option><option value="2K3DES">2K3DES</option><option value="3K3DES">3K3DES</option></select>
                  </label>
                  <KeyField slot="piccNew" draft={draft} setDraft={setDraft} type={draft.picc.newType} version={draft.picc.newVersion} onVersion={(v) => set('picc.newVersion', v)} isNew={isNew} onReveal={setReveal} canReveal={isAdmin} />
                </>
              )}
              <div className="cred-checks">
                <Check label="Permitir cambiar la clave maestra" value={draft.picc.settings.allowChangeMaster} onChange={(v) => set('picc.settings.allowChangeMaster', v)} />
                <Check label="Listar aplicaciones sin autenticar" value={draft.picc.settings.freeDirList} onChange={(v) => set('picc.settings.freeDirList', v)} />
                <Check label="Crear/borrar aplicaciones sin autenticar" value={draft.picc.settings.freeCreateDelete} onChange={(v) => set('picc.settings.freeCreateDelete', v)} />
                <Check label="Configuración modificable" value={draft.picc.settings.configChangeable} onChange={(v) => set('picc.settings.configChangeable', v)} />
              </div>
              <Check label="UID aleatorio (la tarjeta anuncia un UID distinto en cada lectura)" value={draft.picc.randomUid} onChange={(v) => set('picc.randomUid', v)} />
              {draft.picc.randomUid && <div className="msg warn small">El UID aleatorio es <b>irreversible</b>: una tarjeta que lo activa no vuelve a mostrar su UID real. Los lectores deben usar el UID real (GetCardUID) o la diversificación de claves.</div>}
              {!draft.picc.settings.configChangeable && <div className="msg warn small">Con «Configuración modificable» desactivado ya no podrá cambiar estos ajustes ni el UID aleatorio en esas tarjetas.</div>}
            </fieldset>

            <fieldset disabled={ro} className="cred-fieldset">
              <legend>Aplicación</legend>
              <div className="cred-grid">
                <label>AID (3 bytes hex, p. ej. F51234)<input className="mono" maxLength={6} value={draft.app.aid} onChange={(e) => set('app.aid', e.target.value.toUpperCase())} /></label>
                <label>ISO FID (hex, opcional)<input className="mono" maxLength={4} value={draft.app.isoFid} onChange={(e) => set('app.isoFid', e.target.value.toUpperCase())} /></label>
                <label>Nombre DF (opcional)<input maxLength={16} value={draft.app.dfName} onChange={(e) => set('app.dfName', e.target.value)} /></label>
                <label>Cantidad de claves (3-14)<input type="number" min="3" max="14" value={draft.app.keyCount} onChange={(e) => set('app.keyCount', e.target.value)} /></label>
              </div>
              <div className="muted small">Cifrado de la aplicación: AES-128. Claves: 0 = maestra, 1 = lectura, 2 = escritura; las demás quedan en cero.</div>
              <div className="cred-checks">
                <Check label="Permitir cambiar la clave maestra" value={draft.app.settings.allowChangeMaster} onChange={(v) => set('app.settings.allowChangeMaster', v)} />
                <Check label="Listar archivos sin autenticar" value={draft.app.settings.freeDirList} onChange={(v) => set('app.settings.freeDirList', v)} />
                <Check label="Crear/borrar archivos sin autenticar" value={draft.app.settings.freeCreateDelete} onChange={(v) => set('app.settings.freeCreateDelete', v)} />
                <Check label="Configuración modificable" value={draft.app.settings.configChangeable} onChange={(v) => set('app.settings.configChangeable', v)} />
              </div>
              <label>Quién puede cambiar claves
                <select value={draft.app.settings.changeKeyAccess} onChange={(e) => set('app.settings.changeKeyAccess', Number(e.target.value))}>
                  <option value={0}>Solo la clave maestra (0)</option><option value={14}>Cada clave a sí misma</option><option value={15}>Congelado (nadie)</option>
                </select>
              </label>
              <Check label="Diversificar las claves por tarjeta (NXP AN10922, AES-128: UID + AID + identificador de sistema)" value={draft.app.diversify} onChange={(v) => set('app.diversify', v)} />
              {draft.app.diversify && (
                <label>Identificador de sistema (hex, hasta 21 bytes)<input className="mono" maxLength={42} value={draft.app.systemId} onChange={(e) => set('app.systemId', e.target.value.toUpperCase())} /></label>
              )}
              <div className="muted small">Con diversificación, las claves de abajo son «claves maestras»: la clave real de cada tarjeta se deriva de ellas y de su UID.</div>
              <KeyField slot="appMaster" draft={draft} setDraft={setDraft} type="AES" version={draft.app.versions.appMaster} onVersion={(v) => set('app.versions.appMaster', v)} isNew={isNew} onReveal={setReveal} canReveal={isAdmin} />
              <KeyField slot="read" draft={draft} setDraft={setDraft} type="AES" version={draft.app.versions.read} onVersion={(v) => set('app.versions.read', v)} isNew={isNew} onReveal={setReveal} canReveal={isAdmin} />
              <KeyField slot="write" draft={draft} setDraft={setDraft} type="AES" version={draft.app.versions.write} onVersion={(v) => set('app.versions.write', v)} isNew={isNew} onReveal={setReveal} canReveal={isAdmin} />
            </fieldset>

            <fieldset disabled={ro} className="cred-fieldset">
              <legend>Archivo de datos</legend>
              <div className="cred-grid">
                <label>N° de archivo (0-31)<input type="number" min="0" max="31" value={draft.file.no} onChange={(e) => set('file.no', e.target.value)} /></label>
                <label>Tipo
                  <select value={draft.file.type} onChange={(e) => set('file.type', e.target.value)}><option value="standard">Estándar</option><option value="backup">Backup (con commit)</option></select>
                </label>
                <label>Comunicación
                  <input value="Cifrado completo (obligatorio)" readOnly disabled />
                </label>
              </div>
              <div className="muted small">Derechos: lectura = clave 1, escritura = clave 2, lectura/escritura = clave 2, cambio de derechos = clave 0. El archivo ocupa 64 bytes, solo con números (RUN, empresa, zonas y caducidad; ver el formato en el README).</div>
            </fieldset>

            {!ro && (
              <>
                <div className="cred-actions">
                  <button className="btn primary" onClick={save}>{isNew ? 'Crear perfil' : 'Guardar cambios'}</button>
                  {dirty && <span className="cred-badge st-pending">Cambios sin guardar</span>}
                  {!isNew && !draft.active && <button className="btn" onClick={activate}>Activar este perfil</button>}
                  {!isNew && <button className="btn" onClick={remove}>Eliminar</button>}
                  <button className="btn flat" onClick={discard}>Descartar</button>
                </div>
                {msg && <div className={`msg ${msg.kind}`}>{msg.text}</div>}
              </>
            )}
          </div>
        )}
      </section>
      {reveal && draft && <RevealDialog profile={draft} slot={reveal} onClose={() => setReveal(null)} />}
      {backup && <BackupDialog mode={backup} onClose={(done) => { setBackup(null); if (done) reload(); }} />}
    </div>
  );
}

function RevealDialog({ profile, slot, onClose }) {
  const [pw, setPw] = useState('');
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!res) return undefined;
    const t = setTimeout(onClose, 30000); // la clave se oculta sola a los 30 s
    return () => clearTimeout(t);
  }, [res, onClose]);
  async function go() {
    setErr('');
    try { setRes(await api.post(`/api/credentials/desfire-profiles/${profile.id}/reveal`, { slot, password: pw })); } catch (e) { setErr(e.message); }
  }
  return (
    <Modal title="Revelar clave" onClose={onClose}>
      <div className="form">
        <div className="msg warn small">Esta acción queda registrada en la auditoría. Cualquiera que vea esta clave puede copiar las tarjetas del sistema.</div>
        <div>{SLOT_LABEL[slot]}</div>
        {!res ? (
          <>
            <label>Confirme con su contraseña<input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && pw && go()} /></label>
            {err && <div className="msg error">{err}</div>}
            <div className="cred-actions"><button className="btn primary" disabled={!pw} onClick={go}>Revelar</button><button className="btn" onClick={onClose}>Cancelar</button></div>
          </>
        ) : (
          <>
            <div className="mono cred-secret">{res.hex}</div>
            <div className="muted small">Tipo {res.type}. Se oculta automáticamente en 30 segundos.</div>
            <div className="cred-actions"><button className="btn" onClick={() => navigator.clipboard?.writeText(res.hex)}>Copiar</button><button className="btn primary" onClick={onClose}>Cerrar</button></div>
          </>
        )}
      </div>
    </Modal>
  );
}

function BackupDialog({ mode, onClose }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [cur, setCur] = useState('');
  const [file, setFile] = useState(null);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  async function exportNow() {
    setErr('');
    if (pw !== pw2) return setErr('Las contraseñas del respaldo no coinciden.');
    try {
      const data = await api.post('/api/credentials/desfire-profiles/export', { password: pw, currentPassword: cur });
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `omniguard-claves-desfire-${new Date().toISOString().slice(0, 10)}.ocbak`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      setDone('Respaldo generado. Guárdelo fuera de este servidor y no pierda su contraseña: sin ella no se puede abrir.');
    } catch (e) { setErr(e.message); }
  }
  async function importNow() {
    setErr('');
    try {
      const backup = JSON.parse(await file.text());
      const r = await api.post('/api/credentials/desfire-profiles/import', { password: pw, backup });
      setDone(`Perfiles importados: ${r.imported.map((p) => p.name).join(', ')}.`);
    } catch (e) { setErr(e instanceof SyntaxError ? 'El archivo no es un respaldo válido.' : e.message); }
  }
  return (
    <Modal title={mode === 'export' ? 'Respaldo cifrado de claves' : 'Importar respaldo de claves'} onClose={() => onClose(!!done)}>
      <div className="form">
        {mode === 'export' ? (
          <>
            <div className="muted small">Se exportan todos los perfiles (claves y revisiones) cifrados con una contraseña propia (scrypt + AES-256-GCM).</div>
            <label>Su contraseña actual<input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></label>
            <label>Contraseña del respaldo (mín. 10 caracteres)<input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
            <label>Repita la contraseña del respaldo<input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
          </>
        ) : (
          <>
            <label>Archivo de respaldo (.ocbak)<input type="file" accept=".ocbak,application/json" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
            <label>Contraseña del respaldo<input type="password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
            <div className="muted small">Los perfiles se agregan; si el nombre existe se les agrega «(importado)». El perfil activo no cambia.</div>
          </>
        )}
        {err && <div className="msg error">{err}</div>}
        {done && <div className="msg ok">{done}</div>}
        <div className="cred-actions">
          {!done && mode === 'export' && <button className="btn primary" disabled={!cur || pw.length < 10} onClick={exportNow}>Exportar</button>}
          {!done && mode === 'import' && <button className="btn primary" disabled={!file || !pw} onClick={importNow}>Importar</button>}
          <button className="btn" onClick={() => onClose(!!done)}>{done ? 'Cerrar' : 'Cancelar'}</button>
        </div>
      </div>
    </Modal>
  );
}
