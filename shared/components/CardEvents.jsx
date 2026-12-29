import { useCallback, useEffect, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useLive } from './useLive.jsx';
import { CARD_REASON_TEXT, describeCardEvent, manualMessage } from '../eventDetail.js';
import { padNo } from '../credentialFormat.js';

// Decisiones de acceso con tarjeta (autorizado en verde / denegado en rojo).

export function CardBadge({ ev }) {
  if (ev.kind === 'manual') return <span className="cred-badge st-manual">Manual</span>;
  return (
    <span className={`cred-badge ${ev.granted ? 'st-active' : 'st-revoked'}`}>
      {ev.granted ? 'Autorizado' : 'Denegado'}
    </span>
  );
}

/** Tabla de eventos de tarjeta. `showDevice` agrega la columna del dispositivo; `showPerson` la de persona. */
export function CardEventsTable({ rows, showDevice = false, showPerson = true }) {
  const cols = 3 + (showDevice ? 1 : 0) + (showPerson ? 1 : 0);
  return (
    <div className="table-wrap short">
      <table className="grid">
        <thead>
          <tr>
            <th>Hora</th>
            {showDevice && <th>Dispositivo</th>}
            {showPerson && <th>Persona</th>}
            <th>Resultado</th>
            <th>Motivo</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.id} title={describeCardEvent(e)}>
              <td className="nowrap">{fmtDate(e.ts)}</td>
              {showDevice && <td>{(e.kind === 'manual' ? e.doorName : null) ?? e.deviceName ?? `#${e.deviceId}`}</td>}
              {showPerson && <td>{e.kind === 'manual' ? `Operador: ${e.operator ?? '—'}` : e.person ? `${e.person}${e.credentialNumber != null ? ` (N° ${padNo(e.credentialNumber)})` : ''}` : <span className="muted">—</span>}</td>}
              <td><CardBadge ev={e} /></td>
              <td>{e.kind === 'manual' ? manualMessage(e) : CARD_REASON_TEXT[e.reason] ?? e.reason}</td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={cols} className="muted">Sin accesos con tarjeta.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

/** Sección "Accesos con tarjeta" de un dispositivo (en vivo). */
export function DeviceCardEvents({ deviceId }) {
  const rows = useCardEvents(deviceId, 50);
  return (
    <>
      <h4>Accesos con tarjeta</h4>
      <CardEventsTable rows={rows} />
    </>
  );
}

/** Últimos accesos con tarjeta (opcionalmente de un dispositivo), actualizados en vivo por 'access:card'. */
export function useCardEvents(deviceId = null, limit = 50) {
  const [rows, setRows] = useState([]);
  const load = useCallback(() => {
    const q = deviceId != null ? `&deviceId=${deviceId}` : '';
    api.get(`/api/access/card-events?limit=${limit}${q}`, { silent: true }).then(setRows).catch(() => setRows([]));
  }, [deviceId, limit]);
  useEffect(() => {
    setRows([]);
    load();
  }, [load]);
  useLive(['access:card', 'connect'], (ev) => {
    if (!ev || ev.deviceId == null) return void load();
    if (deviceId != null && ev.deviceId !== deviceId) return;
    setRows((list) => (list.some((r) => r.id === ev.id) ? list : [ev, ...list].slice(0, limit)));
  });
  return rows;
}
