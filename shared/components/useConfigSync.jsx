import { useCallback, useEffect, useRef, useState } from 'react';
import { connectSocket } from '@app/api.js';

const DEBOUNCE_MS = 300;

const toList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

/**
 * Sincronización en vivo de pantallas de configuración (web y escritorio).
 *
 * Escucha `config:changed` { module, entity, id, action, by, at } del servidor y vuelve a cargar la lista
 * con `reload` (debounce ~300 ms). También recarga al reconectar el socket.
 *  - module: módulo(s) a escuchar (string o array); '*' = cualquiera.
 *  - opts.entity: restringe a una o varias entidades (opcional).
 *
 * Manejo de borradores (opcional). Si se pasan { selId, selected, draft, isNew, setDraft, setSelId }:
 *  - borrador sin cambios: se refresca solo con la versión nueva (o se cierra si el elemento fue eliminado);
 *  - borrador con cambios propios: NO se pisa; se devuelve `conflict` ({ action: 'updated'|'deleted', by })
 *    para mostrar <ConfigConflict sync={...} /> con opción de recargar.
 *  - opts.toDraft(item): arma el borrador a partir del elemento de la lista (igual que usa la página al seleccionar).
 *  - opts.fingerprint(x): reduce borrador/elemento a un valor comparable; sirve para ignorar campos volátiles
 *    (estado, último contacto, etc.) y contraseñas.
 */
export function useConfigSync(module, reload, opts = {}) {
  const {
    entity, selId = null, selected = null, draft = null, isNew = false,
    toDraft = (x) => x, fingerprint = (x) => JSON.stringify(x), setDraft, setSelId,
  } = opts;
  const [conflict, setConflict] = useState(null);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const lastBy = useRef(null);
  const st = useRef({ id: null, snap: null, dismissed: null });

  const modKey = toList(module).join('|');
  const entKey = toList(entity).join('|');
  useEffect(() => {
    const mods = toList(module);
    const ents = toList(entity);
    const s = connectSocket();
    let t = null;
    const schedule = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        try {
          Promise.resolve(reloadRef.current?.()).catch(() => {});
        } catch {
          /* ignorar */
        }
      }, DEBOUNCE_MS);
    };
    const onChange = (ev) => {
      if (!ev) return;
      if (!mods.includes('*') && !mods.includes(ev.module)) return;
      if (ents.length && !ents.includes(ev.entity)) return;
      lastBy.current = ev.by ?? null;
      schedule();
    };
    s.on('config:changed', onChange);
    s.on('connect', schedule);
    return () => {
      clearTimeout(t);
      s.off('config:changed', onChange);
      s.off('connect', schedule);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modKey, entKey]);

  // Reconciliación del borrador con la lista recargada.
  useEffect(() => {
    if (!setDraft) return;
    const s = st.current;
    if (isNew || !draft || selId == null) {
      st.current = { id: null, snap: null, dismissed: null };
      setConflict(null);
      return;
    }
    const dj = fingerprint(draft);
    const sj = selected ? fingerprint(toDraft(selected)) : null;
    if (s.id !== selId) {
      st.current = { id: selId, snap: sj ?? dj, dismissed: null }; // recién seleccionado: línea base
      setConflict(null);
      return;
    }
    if (!selected) {
      // eliminado por otro usuario
      if (dj === s.snap) {
        st.current = { id: null, snap: null, dismissed: null };
        setDraft(null);
        setSelId?.(null);
        setConflict(null);
      } else if (s.dismissed !== 'deleted') {
        setConflict({ action: 'deleted', by: lastBy.current });
      }
      return;
    }
    if (dj === sj) {
      s.snap = sj;
      s.dismissed = null;
      setConflict(null);
      return;
    }
    if (dj === s.snap) {
      // sin cambios propios: se refresca el panel
      s.snap = sj;
      setDraft(toDraft(selected));
      setConflict(null);
      return;
    }
    // hay cambios propios sin guardar
    if (sj !== s.snap && s.dismissed !== sj) setConflict({ action: 'updated', by: lastBy.current });
    else if (sj === s.snap) setConflict(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, selected, selId, isNew]);

  /** Descarta el borrador propio y toma la versión del servidor (o cierra el panel si fue eliminado). */
  const reloadDraft = useCallback(() => {
    st.current = { id: selId, snap: null, dismissed: null };
    setConflict(null);
    if (selected) {
      st.current.snap = fingerprint(toDraft(selected));
      setDraft?.(toDraft(selected));
    } else {
      st.current = { id: null, snap: null, dismissed: null };
      setDraft?.(null);
      setSelId?.(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selId, selected]);

  /** Oculta el aviso y conserva el borrador propio. */
  const dismiss = useCallback(() => {
    st.current.dismissed = selected ? fingerprint(toDraft(selected)) : 'deleted';
    setConflict(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  return { conflict, reloadDraft, dismiss };
}

/** Borrador de un dispositivo (genérico o de acceso): la contraseña MQTT nunca viaja del servidor. */
export const deviceDraft = (d) => ({ ...d, mqttPassword: '' });
/** Solo los campos editables: el estado y el último contacto cambian solos y no cuentan como cambios. */
export const deviceFingerprint = (x) => JSON.stringify([x.name, x.type, x.location, x.mqttUsername, x.mqttPassword, x.config ?? null, x.icon ?? null]);

/** Aviso no intrusivo de conflicto con el borrador abierto. */
export function ConfigConflict({ sync }) {
  const c = sync?.conflict;
  if (!c) return null;
  const who = c.by ? ` (${c.by})` : '';
  return (
    <div className="msg warn conflict-note" role="status">
      <span>
        {c.action === 'deleted' ? 'Otro usuario eliminó este elemento' : 'Otro usuario modificó este elemento'}
        {who}. Sus cambios sin guardar se conservan.
      </span>
      <span className="conflict-actions">
        <button type="button" className="btn small" onClick={sync.reloadDraft}>
          {c.action === 'deleted' ? 'Cerrar panel' : 'Recargar'}
        </button>
        <button type="button" className="btn small flat" onClick={sync.dismiss}>Mantener mis cambios</button>
      </span>
    </div>
  );
}
