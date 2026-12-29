import { useCallback, useEffect, useState } from 'react';
import { api } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useLive } from '../components/hooks.jsx';

const CONFIRM_OFF = {
  access: 'Al desactivar Control de acceso el servidor deja de autorizar aperturas: no decide accesos con tarjeta ni envía órdenes a las puertas. Las puertas que estén liberadas no se cierran solas.',
  telephony: 'Al desactivar Telefonía se cortan las llamadas en curso y dejan de sonar los intercomunicadores.',
};

/** Configuración > Módulos (solo Administrador): activa o desactiva las funciones opcionales. */
export default function ModulesTask() {
  const { refreshUser } = useAuth();
  const [modules, setModules] = useState([]);
  const [draft, setDraft] = useState(() => new Set());
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 6000);
  };

  const take = (list) => {
    setModules(list);
    setDraft(new Set(list.filter((m) => !m.fixed && m.enabled).map((m) => m.key)));
  };
  const load = useCallback(() => api.get('/api/modules').then(take).catch((e) => flash('error', e.message)), []);
  useEffect(() => {
    load();
  }, [load]);

  const optional = modules.filter((m) => !m.fixed);
  const nameOf = (key) => modules.find((m) => m.key === key)?.name ?? key;
  const dirty = optional.some((m) => m.enabled !== draft.has(m.key));
  useLive(['modules:changed', 'license:status'], () => {
    if (!dirty) load();
  });

  /** Motivo por el que la licencia no permite activarlo (null = permitido). */
  const blocked = (m) => {
    if (m.licensed === false) return 'No incluido en la licencia';
    const req = m.requires && modules.find((x) => x.key === m.requires);
    return req && blocked(req) ? `Requiere «${req.name}», no incluido en la licencia` : null;
  };

  function toggle(mod) {
    const next = new Set(draft);
    if (next.has(mod.key)) {
      const dependents = optional.filter((m) => m.requires === mod.key && next.has(m.key));
      if (dependents.length) {
        const names = dependents.map((m) => `«${m.name}»`).join(', ');
        if (!window.confirm(`${names} requiere «${mod.name}»: también se quitará. ¿Continuar?`)) return;
        for (const m of dependents) next.delete(m.key);
      }
      next.delete(mod.key);
    } else {
      next.add(mod.key);
      if (mod.requires) next.add(mod.requires);
    }
    setDraft(next);
  }

  async function apply() {
    const warnings = optional.filter((m) => m.enabled && !draft.has(m.key) && CONFIRM_OFF[m.key]).map((m) => CONFIRM_OFF[m.key]);
    if (warnings.length && !window.confirm(`${warnings.join('\n\n')}\n\n¿Aplicar los cambios?`)) return;
    setBusy(true);
    try {
      take(await api.put('/api/modules', { modules: [...draft] }));
      await refreshUser?.();
      flash('ok', 'Módulos aplicados.');
    } catch (e) {
      flash('error', e.message);
    } finally {
      setBusy(false);
    }
  }

  const row = (m, checked, onChange, reason = null) => (
    <div key={m.key}>
      <label className="check">
        <input type="checkbox" checked={checked} disabled={!onChange || busy} onChange={onChange} />
        {m.name}
      </label>
      <div className="muted small">{m.description}{m.requires ? ` Requiere «${nameOf(m.requires)}».` : ''}</div>
      {reason && <div className="muted small"><strong>{reason}</strong></div>}
    </div>
  );

  return (
    <div className="manage">
      <div className="actionbar">
        <button className="btn primary" disabled={!dirty || busy} onClick={apply}>Aplicar</button>
        <button className="btn" disabled={!dirty || busy} onClick={load}>Cancelar</button>
        {msg && <span className={`msg-inline ${msg.kind}`}>{msg.text}</span>}
      </div>
      <div className="task-pane">
        <div className="muted small">Desactivar un módulo lo oculta para todos los usuarios y no borra sus datos: al activarlo de nuevo vuelve como estaba.</div>
        <div className="form">
          <h4>A elección</h4>
          {optional.map((m) => row(m, draft.has(m.key), blocked(m) ? null : () => toggle(m), blocked(m)))}
          <h4>Siempre incluidos</h4>
          {modules.filter((m) => m.fixed).map((m) => row(m, true, null))}
        </div>
      </div>
    </div>
  );
}
