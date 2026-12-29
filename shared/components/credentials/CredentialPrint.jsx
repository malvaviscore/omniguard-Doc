import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { platform } from '../../platform.js';
import { api, fmtDate } from '@app/api.js';
import { useConfigSync } from '../useConfigSync.jsx';
import { Modal, StatusBadge, STATUS_LABEL } from './common.jsx';
import { CredentialAvatar, loadCredentialPhoto } from './CredentialPhoto.jsx';
import { padNo } from '../../credentialFormat.js';
import { FORMATS, buildPrintHtml, cardBackHtml, cardCss, cardFrontHtml, cardFromCredential, fitCardText } from '../../credentialPrint.js';
import { getPalette, subscribePalette } from '../../theme.js';
import { PRINT_FONT_CSS } from '../../printFonts.js';
import { disposeFrame, prepareFrame, printFrame } from './printRuntime.js';

const MAX_PER_JOB = 300;
const yyyymmdd = () => {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
};
const isRisky = (c) => c.status === 'revoked' || c.expired;
const riskText = (c) => (c.status === 'revoked' ? 'revocada' : 'vencida');

/** Tarjeta (frente o dorso) a escala real x2 con el mismo HTML/CSS que se imprime. */
function CardPreview({ html, label }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let alive = true;
    const run = () => { if (alive) fitCardText(el); };
    run();
    document.fonts?.ready.then(run);
    return () => { alive = false; };
  }, [html]);
  return (
    <figure className="og-prevbox">
      <div className="og-prev">
        <div className="og-prev-in" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
      </div>
      <figcaption className="muted small">{label}</figcaption>
    </figure>
  );
}

export default function CredentialPrint({ canWrite, isAdmin }) {
  const [items, setItems] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [q, setQ] = useState('');
  const [fCompany, setFCompany] = useState('');
  const [fDept, setFDept] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [onlyNew, setOnlyNew] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [focusId, setFocusId] = useState(null);
  const [format, setFormat] = useState('cr80');
  const [duplex, setDuplex] = useState(false);
  const [contact, setContact] = useState('');
  const [contactDraft, setContactDraft] = useState('');
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [risky, setRisky] = useState(null); // { kind, list }
  const [pending, setPending] = useState(null); // { ids, format, duplex, via }
  const frameRef = useRef(null);
  const [palette, setPalette] = useState(getPalette);
  useEffect(() => subscribePalette(setPalette), []);

  const flash = useCallback((kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg((m) => (m?.text === text ? null : m)), 8000);
  }, []);

  const reload = useCallback(async () => {
    const [c, co, de, st] = await Promise.all([
      api.get('/api/credentials'),
      api.get('/api/credentials/companies'),
      api.get('/api/credentials/departments'),
      api.get('/api/credentials/print-settings'),
    ]);
    setItems(c);
    setCompanies(co);
    setDepartments(de);
    setContact(st.contact ?? '');
    setContactDraft((d) => (d === '' ? st.contact ?? '' : d));
  }, []);
  useEffect(() => { reload().catch((e) => flash('error', e.message)); }, [reload, flash]);
  useConfigSync('credentials', () => reload().catch(() => {}));
  useEffect(() => () => disposeFrame(frameRef.current), []);

  const deptsOf = useMemo(() => departments.filter((d) => !fCompany || String(d.companyId) === String(fCompany)), [departments, fCompany]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    const num = term.replace(/^0+(?=\d)/, '');
    const run = term.replace(/[.\-\s]/g, '');
    return items.filter((c) => {
      if (fCompany && String(c.companyId) !== String(fCompany)) return false;
      if (fDept && String(c.departmentId) !== String(fDept)) return false;
      if (fStatus === 'expired' ? !(c.expired && c.status !== 'revoked') : fStatus && c.status !== fStatus) return false;
      if (onlyNew && c.printCount > 0) return false;
      if (!term) return true;
      return `${c.firstName} ${c.lastNames}`.toLowerCase().includes(term)
        || String(c.credentialNumber).includes(num)
        || (run && (c.run ?? '').replace('-', '').toLowerCase().includes(run));
    });
  }, [items, q, fCompany, fDept, fStatus, onlyNew]);

  const byId = useMemo(() => new Map(items.map((c) => [c.id, c])), [items]);
  const selectedList = useMemo(
    () => [...selected].map((id) => byId.get(id)).filter(Boolean).sort((a, b) => a.credentialNumber - b.credentialNumber),
    [selected, byId]
  );
  const focused = byId.get(focusId) ?? selectedList[0] ?? filtered[0] ?? null;
  const allFilteredSelected = filtered.length > 0 && filtered.every((c) => selected.has(c.id));

  const toggle = (id) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const toggleAll = () => setSelected((s) => {
    const n = new Set(s);
    if (allFilteredSelected) filtered.forEach((c) => n.delete(c.id)); else filtered.forEach((c) => n.add(c.id));
    return n;
  });

  // Foto de la credencial en foco (la vista previa y la impresión usan la misma caché).
  useEffect(() => {
    let alive = true;
    setPhoto(null);
    if (focused?.hasPhoto) loadCredentialPhoto(focused.id, true, focused.photoUpdatedAt).then((p) => { if (alive) setPhoto(p); });
    return () => { alive = false; };
  }, [focused?.id, focused?.hasPhoto, focused?.photoUpdatedAt]);

  const frontHtml = useMemo(() => (focused ? cardFrontHtml(cardFromCredential(focused, photo), palette) : ''), [focused, photo, palette]);
  const backHtml = useMemo(() => (focused && duplex ? cardBackHtml(cardFromCredential(focused), contact, palette) : ''), [focused, duplex, contact, palette]);

  async function saveContact() {
    try {
      const r = await api.put('/api/credentials/print-settings', { contact: contactDraft });
      setContact(r.contact);
      setContactDraft(r.contact);
      flash('ok', 'Ajustes de impresión guardados.');
    } catch (e) { flash('error', e.message); }
  }

  function startJob(kind) {
    if (!selectedList.length) return flash('error', 'Seleccione al menos una credencial.');
    if (selectedList.length > MAX_PER_JOB) return flash('error', `Seleccione como máximo ${MAX_PER_JOB} credenciales por trabajo.`);
    const list = selectedList.filter(isRisky);
    if (list.length) setRisky({ kind, list });
    else runJob(kind);
  }

  async function runJob(kind) {
    setRisky(null);
    setBusy(true);
    disposeFrame(frameRef.current);
    frameRef.current = null;
    setPending(null);
    const job = { ids: selectedList.map((c) => c.id), format, duplex };
    try {
      const cards = [];
      for (const c of selectedList) cards.push(cardFromCredential(c, await loadCredentialPhoto(c.id, c.hasPhoto, c.photoUpdatedAt)));
      const html = buildPrintHtml({ cards, format, duplex, contact, fontCss: PRINT_FONT_CSS, palette: getPalette() });
      const { frame, html: finalHtml } = await prepareFrame(html);
      frameRef.current = frame;
      if (kind === 'pdf' && platform.printPdf) {
        const r = await window.omni.printPdf({ html: finalHtml, format, suggestedName: `credenciales-${yyyymmdd()}.pdf` });
        disposeFrame(frame);
        frameRef.current = null;
        if (r?.ok) {
          flash('ok', `PDF guardado en ${r.path}`);
          setPending({ ...job, format: 'pdf', via: 'pdf' });
        } else if (!r?.canceled) flash('error', r?.message || 'No se pudo generar el PDF.');
      } else {
        if (kind === 'pdf') flash('ok', 'Elija «Guardar como PDF» como impresora.');
        printFrame(frame);
        setPending({ ...job, format: kind === 'pdf' ? 'pdf' : format, via: 'print' });
      }
    } catch (e) {
      disposeFrame(frameRef.current);
      frameRef.current = null;
      flash('error', e.message || 'No se pudo preparar la impresión.');
    } finally {
      setBusy(false);
    }
  }

  async function answerPending(yes) {
    const p = pending;
    setPending(null);
    disposeFrame(frameRef.current);
    frameRef.current = null;
    if (!yes || !p) return;
    try {
      const r = await api.post('/api/credentials/print-log', { ids: p.ids, format: p.format, duplex: p.duplex });
      flash('ok', `Se registró la impresión de ${r.count} credencial${r.count === 1 ? '' : 'es'}.`);
      await reload();
    } catch (e) { flash('error', `No se pudo registrar la impresión: ${e.message}`); }
  }

  return (
    <div className="cred-panel">
      <style>{cardCss(palette)}</style>
      {msg && <div className={`msg ${msg.kind}`}>{msg.text}</div>}
      {!canWrite && <div className="msg warn">Su rol permite ver la vista previa, pero imprimir requiere permiso de escritura en Acreditaciones.</div>}
      <div className="print-root">
        <div className="print-left">
          <div className="cred-toolbar">
            <input className="search" placeholder="Buscar por nombre, RUN o N°…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select value={fCompany} onChange={(e) => { setFCompany(e.target.value); setFDept(''); }}>
              <option value="">Todas las empresas</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <select value={fDept} onChange={(e) => setFDept(e.target.value)}>
              <option value="">Todos los departamentos</option>
              {deptsOf.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <select value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
              <option value="">Todos los estados</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              <option value="expired">Vencidas</option>
            </select>
            <label className="check"><input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> No impresas</label>
          </div>
          <div className="table-wrap print-list">
            <table className="grid">
              <thead>
                <tr>
                  <th><input type="checkbox" aria-label="Seleccionar todas las filtradas" checked={allFilteredSelected} onChange={toggleAll} /></th>
                  <th>N°</th><th>Nombre</th><th>Empresa / Depto.</th><th>Estado</th><th>Impresión</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((c) => (
                  <tr key={c.id} className={c.id === focused?.id ? 'print-focus' : ''} onClick={() => setFocusId(c.id)}>
                    <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Seleccionar N° ${padNo(c.credentialNumber)}`} checked={selected.has(c.id)} onChange={() => { toggle(c.id); setFocusId(c.id); }} /></td>
                    <td className="mono nowrap">{padNo(c.credentialNumber)}</td>
                    <td><span className="cred-namecell"><CredentialAvatar id={c.id} hasPhoto={c.hasPhoto} photoUpdatedAt={c.photoUpdatedAt} name={`${c.firstName} ${c.lastNames}`} size={26} /><span>{c.firstName} {c.lastNames}</span></span></td>
                    <td>{c.companyName ?? '—'}{c.departmentName ? <div className="muted small">{c.departmentName}</div> : null}</td>
                    <td><StatusBadge c={c} /></td>
                    <td className="small nowrap">
                      {c.printCount > 0
                        ? <><span className="cred-badge st-active">Impresa ({c.printCount})</span><div className="muted">{fmtDate(c.lastPrintedAt)}</div></>
                        : <span className="muted">No impresa</span>}
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && <tr><td colSpan="6" className="muted">Sin acreditaciones que coincidan.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="muted small">{filtered.length} en la lista · {selected.size} seleccionada{selected.size === 1 ? '' : 's'}</div>
        </div>

        <div className="print-right">
          <div className="print-opts">
            <label>Formato
              <select value={format} onChange={(e) => setFormat(e.target.value)}>
                {Object.entries(FORMATS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </label>
            <label className="check"><input type="checkbox" checked={duplex} onChange={(e) => setDuplex(e.target.checked)} /> Imprimir dorso</label>
            {format === 'a4' && <div className="muted small">Hoja apaisada, 4 × 2 tarjetas. Con dorso, la hoja siguiente trae los dorsos con las columnas en espejo: imprima a doble cara volteando por el borde corto.</div>}
            {format === 'cr80' && duplex && <div className="muted small">Cada tarjeta sale en dos páginas consecutivas: frente y dorso.</div>}
            <div className="print-actions">
              <button className="btn primary" disabled={!canWrite || busy || !selectedList.length} onClick={() => startJob('print')}>{busy ? 'Preparando…' : 'Imprimir'}</button>
              <button className="btn" disabled={!canWrite || busy || !selectedList.length} onClick={() => startJob('pdf')}>Descargar PDF</button>
              <span className="muted small">{selectedList.length} seleccionada{selectedList.length === 1 ? '' : 's'}{duplex ? ' · con dorso' : ''}</span>
            </div>
            {!platform.printPdf && <div className="muted small">En el navegador, «Descargar PDF» abre el diálogo de impresión: elija «Guardar como PDF» como impresora.</div>}
          </div>

          {pending && (
            <div className="msg warn print-confirm" role="alert">
              <b>{pending.via === 'pdf' ? '¿Registrar estas credenciales como impresas?' : '¿Se imprimieron correctamente?'}</b>
              <span className="muted small"> {pending.ids.length} credencial{pending.ids.length === 1 ? '' : 'es'}. Solo se registra si responde «Sí».</span>
              <span className="print-confirm-btns">
                <button className="btn small primary" onClick={() => answerPending(true)}>Sí</button>
                <button className="btn small" onClick={() => answerPending(false)}>No</button>
              </span>
            </div>
          )}

          {focused ? (
            <div className="print-preview">
              <div className="muted small">Vista previa a escala real ×2 · N° {padNo(focused.credentialNumber)} · {focused.firstName} {focused.lastNames}</div>
              <div className="print-cards">
                <CardPreview html={frontHtml} label="Frente" />
                {duplex && <CardPreview html={backHtml} label="Dorso" />}
              </div>
            </div>
          ) : <div className="muted">No hay credenciales para mostrar.</div>}

          <fieldset className="cred-fieldset">
            <legend>Ajustes de impresión</legend>
            <label>Contacto de devolución (se imprime en el dorso)
              <input value={contactDraft} maxLength={160} disabled={!isAdmin} placeholder="Ej.: Recepción, +56 2 2345 6789" onChange={(e) => setContactDraft(e.target.value)} />
            </label>
            <div className="cred-inline">
              {isAdmin
                ? <button className="btn small" disabled={contactDraft === contact} onClick={saveContact}>Guardar ajustes</button>
                : <span className="muted small">Solo un Administrador puede cambiar este texto.</span>}
            </div>
          </fieldset>
        </div>
      </div>

      {risky && (
        <Modal
          title="Credenciales revocadas o vencidas"
          onClose={() => setRisky(null)}
          footer={<><button className="btn primary" onClick={() => runJob(risky.kind)}>Imprimir igualmente</button><button className="btn" onClick={() => setRisky(null)}>Cancelar</button></>}
        >
          <p>Entre las seleccionadas hay credenciales que no están vigentes:</p>
          <ul className="reader-issues">
            {risky.list.map((c) => <li key={c.id}>N° {padNo(c.credentialNumber)} · {c.firstName} {c.lastNames} ({riskText(c)})</li>)}
          </ul>
          <p><b>¿Imprimir igualmente?</b></p>
        </Modal>
      )}
    </div>
  );
}
