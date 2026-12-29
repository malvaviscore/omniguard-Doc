import { useEffect } from 'react';

/** Diálogo modal simple (Escape o clic fuera para cerrar, salvo `locked`). */
export function Modal({ title, onClose, children, wide = false, locked = false, footer }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !locked) onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, locked]);
  return (
    <div className="cred-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !locked) onClose?.(); }}>
      <div className={`cred-modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="cred-modal-head">
          <h3>{title}</h3>
          {!locked && <button type="button" className="btn small flat" onClick={onClose} aria-label="Cerrar">✕</button>}
        </div>
        <div className="cred-modal-body">{children}</div>
        {footer && <div className="cred-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export const STATUS_LABEL = {
  pending: 'Pendiente de grabar',
  active: 'Activa',
  needs_reburn: 'Requiere regrabar',
  revoked: 'Revocada',
};
export const STATUS_CLASS = { pending: 'st-pending', active: 'st-active', needs_reburn: 'st-reburn', revoked: 'st-revoked' };

export function StatusBadge({ c }) {
  return (
    <span className="cred-badges">
      <span className={`cred-badge ${STATUS_CLASS[c.status] ?? ''}`}>{STATUS_LABEL[c.status] ?? c.status}</span>
      {c.expired && c.status !== 'revoked' && <span className="cred-badge st-expired">Vencida</span>}
      {c.notYetValid && c.status !== 'revoked' && <span className="cred-badge st-pending">Aún no vigente</span>}
    </span>
  );
}

export const fmtDay = (s) => (s ? s.split('-').reverse().join('/') : '—');
