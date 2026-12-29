import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useLive } from '@shared/components/hooks.jsx';
import { usePhone } from '@shared/phoneCtx.js';
import { keyTone } from '@shared/components/ringtone.js';
import { metaIntercom, metaUser, phoneNotice } from '@shared/components/quickCallData.mjs';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
const STATUS = { ringing: 'Timbrando', answered: 'En curso', ended: 'Finalizada', missed: 'Perdida', failed: 'Fallida' };
const DIRECTION = { in: 'Entrante', out: 'Saliente', internal: 'Interna', page: 'Megafonía' };
const durText = (s) => (s == null ? '—' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

/** Página «Llamadas»: teclado de marcación, directorio, historial propio y megafonía. */
export default function Calls() {
  const phone = usePhone();
  const { hasPrivilege } = useAuth();
  const makeCalls = hasPrivilege('make_calls');
  const [number, setNumber] = useState('');
  const [dir, setDir] = useState({ intercoms: [], users: [] });
  const [history, setHistory] = useState([]);
  const [msg, setMsg] = useState(null);
  const [devices, setDevices] = useState([]);
  const [sounds, setSounds] = useState([]);
  const [zones, setZones] = useState([]);
  const [soundId, setSoundId] = useState('');
  const [paging, setPaging] = useState(false);

  const flash = (kind, text) => {
    setMsg({ kind, text });
    setTimeout(() => setMsg(null), 6000);
  };
  const loadDir = useCallback(() => {
    if (makeCalls) api.get('/api/calls/directory', { silent: true }).then((d) => setDir({ intercoms: d?.intercoms ?? [], users: d?.users ?? [] })).catch(() => {});
  }, [makeCalls]);
  const loadHistory = useCallback(() => api.get('/api/calls?limit=50', { silent: true }).then((l) => setHistory(Array.isArray(l) ? l : l?.items ?? [])).catch(() => setHistory([])), []);

  useEffect(() => {
    loadDir();
    loadHistory();
    if (makeCalls) {
      api.get('/api/devices', { silent: true }).then((l) => setDevices(Array.isArray(l) ? l : [])).catch(() => {});
      api.get('/api/telephony/sounds', { silent: true }).then((l) => setSounds(Array.isArray(l) ? l : [])).catch(() => setSounds([]));
    }
  }, [loadDir, loadHistory, makeCalls]);
  // Registro de intercomunicadores/operadores y llamadas terminadas.
  useLive(['telephony:status'], loadDir);
  useLive(['call:ended', 'call:update'], () => loadHistory());

  const pagingZones = useMemo(() => devices.filter((d) => d.category === 'intercom' && d.config?.paging), [devices]);
  const canDial = phone?.canCall && !phone.busy;

  function press(k) {
    keyTone(k);
    setNumber((n) => (n + k).slice(0, 32));
  }
  function call(num, meta = {}) {
    try {
      phone.dial(num, meta);
      setNumber('');
    } catch (e) {
      flash('error', e.message);
    }
  }
  async function page() {
    setPaging(true);
    try {
      await api.post('/api/telephony/page', { deviceIds: zones, soundId: sounds.find((s) => String(s.id) === String(soundId))?.id ?? soundId });
      flash('ok', 'Megafonía enviada.');
    } catch (e) {
      flash('error', e.message);
    } finally {
      setPaging(false);
    }
  }

  const toggleZone = (id) => setZones((z) => (z.includes(id) ? z.filter((x) => x !== id) : [...z, id]));
  // Sin teléfono registrado marcar queda deshabilitado; directorio, historial y megafonía funcionan.
  const regText = phoneNotice(phone);

  return (
    <div className="calls-page">
      {msg && <div className={`msg ${msg.kind}`} role="status">{msg.text}</div>}
      {!makeCalls && <div className="msg warn">Su usuario no puede realizar llamadas; solo ve su historial.</div>}
      {makeCalls && regText && <div className="msg warn">{regText}{phone?.reg.link && <> · <a href={phone.reg.link}>Abrir dirección segura</a></>}</div>}

      {makeCalls && (
        <div className="calls-grid">
          <section className="panel calls-dial" aria-label="Teclado de marcación">
            <h3>Marcar</h3>
            <input
              className="calls-number"
              inputMode="tel"
              value={number}
              maxLength={32}
              placeholder="Extensión"
              aria-label="Número a marcar"
              onChange={(e) => setNumber(e.target.value.replace(/[^0-9*#+]/g, ''))}
              onKeyDown={(e) => e.key === 'Enter' && number && canDial && call(number)}
            />
            <div className="call-pad">
              {KEYS.map((k) => <button key={k} type="button" className="btn call-key" onClick={() => press(k)}>{k}</button>)}
            </div>
            <div className="row-actions">
              <button type="button" className="btn primary big" disabled={!number || !canDial} onClick={() => call(number)}>Llamar</button>
              <button type="button" className="btn" disabled={!number} onClick={() => setNumber((n) => n.slice(0, -1))} aria-label="Borrar un dígito">⌫</button>
            </div>
          </section>

          <section className="panel calls-dir" aria-label="Directorio">
            <h3>Directorio</h3>
            <h4>Intercomunicadores</h4>
            <ul className="calls-list">
              {dir.intercoms.map((i) => (
                <li key={i.deviceId}>
                  <span className={`dot ${i.registered ? 'st-online' : 'st-offline'}`} title={i.registered ? 'Registrado' : 'Sin registro'} />
                  <span className="calls-name">{i.name}<span className="muted small"> · Ext. {i.extension}{i.location ? ` · ${i.location}` : ''}</span></span>
                  <button type="button" className="btn small" disabled={!canDial || !i.registered} onClick={() => call(i.extension, metaIntercom(i))}>Llamar</button>
                </li>
              ))}
              {dir.intercoms.length === 0 && <li className="muted small">No hay intercomunicadores.</li>}
            </ul>
            <h4>Operadores</h4>
            <ul className="calls-list">
              {dir.users.map((u) => (
                <li key={u.userId}>
                  <span className={`dot ${u.registered ? 'st-online' : u.online ? 'st-fault' : 'st-offline'}`} title={u.registered ? 'Disponible' : u.online ? 'Conectado sin teléfono' : 'Desconectado'} />
                  <span className="calls-name">{u.fullName}<span className="muted small"> · Ext. {u.extension}</span></span>
                  <button type="button" className="btn small" disabled={!canDial || !u.registered} onClick={() => call(u.extension, metaUser(u))}>Llamar</button>
                </li>
              ))}
              {dir.users.length === 0 && <li className="muted small">No hay otros operadores.</li>}
            </ul>
          </section>

          <section className="panel calls-page-zones" aria-label="Megafonía">
            <h3>Megafonía</h3>
            <div className="muted small">Reproduce un audio en las zonas elegidas.</div>
            <div className="cam-pick-list">
              {pagingZones.map((d) => (
                <label key={d.id} className="check">
                  <input type="checkbox" checked={zones.includes(d.id)} onChange={() => toggleZone(d.id)} />
                  {d.name}
                </label>
              ))}
              {pagingZones.length === 0 && <div className="muted small">No hay zonas de megafonía configuradas.</div>}
            </div>
            <label className="rep-field">
              <span>Audio</span>
              <select value={soundId} onChange={(e) => setSoundId(e.target.value)}>
                <option value="">(elegir audio)</option>
                {sounds.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            {sounds.length === 0 && <div className="muted small">No hay audios disponibles (los carga un administrador en Telefonía).</div>}
            <div className="row-actions">
              <button type="button" className="btn primary" disabled={paging || zones.length === 0 || !soundId} onClick={page}>{paging ? 'Enviando…' : 'Reproducir'}</button>
            </div>
          </section>
        </div>
      )}

      <section className="panel" aria-label="Historial">
        <h3>Historial</h3>
        <div className="table-wrap short">
          <table className="grid">
            <thead><tr><th>Fecha</th><th>Dirección</th><th>Con</th><th>Estado</th><th>Duración</th></tr></thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="nowrap">{fmtDate(h.startedAt ?? h.started_at)}</td>
                  <td>{DIRECTION[h.direction] ?? h.direction}</td>
                  <td>{h.deviceName ?? h.fromName ?? h.toName ?? h.number ?? '—'}</td>
                  <td>{STATUS[h.status] ?? h.status}</td>
                  <td className="nowrap">{durText(h.durationS ?? h.duration_s)}</td>
                </tr>
              ))}
              {history.length === 0 && <tr><td colSpan="5" className="muted">Sin llamadas.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
