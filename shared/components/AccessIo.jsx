import { useCallback, useEffect, useState } from 'react';
import { api } from '@app/api.js';
import { useLive } from './useLive.jsx';

// Presentación (solo lectura) de la configuración de entradas/salidas que informa el dispositivo (info.io).

export const INPUT_TYPE_LABEL = { door: 'Sensor de puerta', rex: 'Botón de salida', tamper: 'Tamper', alarm: 'Alarma', generic: 'Genérica' };
export const OUTPUT_TYPE_LABEL = { lock: 'Cerradura', siren: 'Sirena', light: 'Luz', generic: 'Genérica' };
export const REASON_LABEL = {
  forced: 'Puerta forzada',
  held_open: 'Puerta abierta demasiado tiempo',
  rex: 'Botón de salida',
  tamper: 'Tamper',
  alarm: 'Alarma',
};
export const REASON_DANGER = new Set(['forced', 'held_open', 'tamper', 'alarm']);
const ACTION_LABEL = { on: 'Encender', off: 'Apagar', pulse: 'Pulso' };

const fmt = (s) => (s ? new Date(s).toLocaleString('es-AR') : '—');

export const inputCfg = (io, n) => io?.inputs?.find((i) => i.n === n) ?? null;
export const outputCfg = (io, n) => io?.outputs?.find((o) => o.n === n) ?? null;

/** "E1 · Sensor de puerta" (o "Entrada 1" si el dispositivo no informó su configuración). */
export function inputLabel(io, n) {
  const c = inputCfg(io, n);
  return c ? `E${n} · ${c.name}` : `Entrada ${n}`;
}
export function outputLabel(io, n) {
  const c = outputCfg(io, n);
  return c ? `S${n} · ${c.name}` : `Salida ${n}`;
}

/** Texto del estado de una entrada: para sensores de puerta "Abierta/Cerrada", para el resto "Activa/Inactiva". */
export function stateText(cfg, state) {
  if (state == null) return '—';
  const active = state === 'active';
  if (state !== 'active' && state !== 'inactive') return String(state);
  if (cfg?.type === 'door') return active ? 'Abierta' : 'Cerrada';
  return active ? 'Activa' : 'Inactiva';
}

/** Motivo del evento, resaltado en rojo si es de riesgo. */
export function ReasonBadge({ reason }) {
  if (!reason || !REASON_LABEL[reason]) return null;
  return <span className={REASON_DANGER.has(reason) ? 'io-reason danger' : 'io-reason'}>{REASON_LABEL[reason]}</span>;
}

/** Descripción de un evento: "E1 · Sensor de puerta — Abierta". */
export function EventText({ io, ev }) {
  return (
    <>
      {inputLabel(io, ev.input)} — {stateText(inputCfg(io, ev.input), ev.state)} <ReasonBadge reason={ev.reason} />
    </>
  );
}

/** Estado actual (entradas: último evento; salidas: estado en vivo y último comando enviado) del dispositivo, en vivo. */
export function useIoState(deviceId) {
  const [st, setSt] = useState({ inputs: {}, outputs: {} });
  const load = useCallback(() => {
    if (deviceId == null) return;
    api.get(`/api/devices/${deviceId}/io-state`, { silent: true }).then(setSt).catch(() => {});
  }, [deviceId]);
  useEffect(() => {
    setSt({ inputs: {}, outputs: {} });
    load();
  }, [load]);
  useLive(['access:event'], (ev) => {
    if (!ev || ev.deviceId == null) return void load(); // 'connect': refresca
    if (ev.deviceId !== deviceId) return;
    setSt((s) => ({ ...s, inputs: { ...s.inputs, [ev.input]: ev.state } }));
  });
  // Estado en vivo de las salidas (informado por el dispositivo o estimado por el servidor).
  useLive(['access:output'], (ev) => {
    if (!ev || ev.deviceId == null || ev.deviceId !== deviceId) return;
    setSt((s) => {
      if (ev.output == null) {
        // el servidor descartó el estado (offline/reconexión): se conserva solo el último comando
        const outputs = {};
        for (const [n, o] of Object.entries(s.outputs ?? {})) outputs[n] = { ...o, state: null, stateTs: null };
        return { ...s, outputs };
      }
      return { ...s, outputs: { ...s.outputs, [ev.output]: { ...s.outputs?.[ev.output], state: ev.state, stateTs: ev.ts } } };
    });
  });
  return {
    ...st,
    reload: load,
    setLastCommand: (n, action) =>
      setSt((s) => ({ ...s, outputs: { ...s.outputs, [n]: { ...s.outputs?.[n], lastCommand: action, ts: new Date().toISOString() } } })),
  };
}

const range = (n) => Array.from({ length: n ?? 0 }, (_, i) => i + 1);
const NOT_REPORTED = 'El dispositivo no informó su configuración.';

function StateCell({ cfg, state }) {
  if (state == null) return <span className="muted">Sin datos</span>;
  const on = state === 'active';
  const danger = on && cfg?.type !== 'rex';
  return (
    <span>
      <span className={`dot ${on ? (danger ? 'st-alarm' : 'st-online') : 'st-offline'}`} /> {stateText(cfg, state)}
    </span>
  );
}

export function InputsTable({ dev, ioState }) {
  const io = dev?.ioConfig ?? null;
  const rows = io ? io.inputs : range(dev?.inputs).map((n) => ({ n, name: `Entrada ${n}` }));
  const assoc = (c) => (c.output != null ? outputLabel(io, c.output) : '—');
  return (
    <div>
      {!io && <div className="muted small">{NOT_REPORTED}</div>}
      <div className="table-wrap short">
        <table className="grid">
          <thead>
            <tr>
              <th>N°</th><th>Nombre</th>
              {io && <><th>Tipo</th><th>Contacto</th><th>Salida asociada</th></>}
              <th>Estado actual</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.n}>
                <td>E{c.n}</td>
                <td>{c.name}</td>
                {io && (
                  <>
                    <td>{INPUT_TYPE_LABEL[c.type] ?? c.type}</td>
                    <td>{c.contact === 'NC' ? 'NC' : 'NA'}</td>
                    <td>{assoc(c)}{c.heldOpenSec ? <span className="muted small"> · alerta a los {c.heldOpenSec} s</span> : null}</td>
                  </>
                )}
                <td><StateCell cfg={c} state={ioState?.inputs?.[c.n]} /></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={io ? 6 : 3} className="muted">El dispositivo no tiene entradas{dev?.inputs == null && !io ? ' informadas' : ''}.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Salidas con sus botones (solo si `operate`). onCommand(n, action) hace el POST (lo resuelve la pantalla). */
export function OutputsTable({ dev, ioState, operate, onCommand }) {
  const io = dev?.ioConfig ?? null;
  const [customOutput, setCustomOutput] = useState(1);
  const unknownCount = !io && dev?.outputs == null;
  const rows = io ? io.outputs : (unknownCount ? [customOutput] : range(dev?.outputs)).map((n) => ({ n, name: `Salida ${n}` }));
  const linked = (n) => (io?.inputs ?? []).filter((i) => i.output === n);
  return (
    <div>
      {!io && <div className="muted small">{NOT_REPORTED}</div>}
      {unknownCount && (
        <div className="inline-fields">
          <label>
            El dispositivo no informó su cantidad de salidas. Número de salida
            <input type="number" min="1" max="1024" value={customOutput} onChange={(e) => setCustomOutput(Math.max(1, Number(e.target.value) || 1))} />
          </label>
        </div>
      )}
      <div className="table-wrap short">
        <table className="grid outputs">
          <thead>
            <tr>
              <th>N°</th><th>Nombre</th>
              {io && <><th>Tipo</th><th>Pulso (s)</th><th>Reposo</th><th>Entradas asociadas</th></>}
              <th>Estado actual</th><th>Último comando</th><th>Acción</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const last = ioState?.outputs?.[c.n];
              return (
                <tr key={c.n}>
                  <td>S{c.n}</td>
                  <td>{c.name}</td>
                  {io && (
                    <>
                      <td>{OUTPUT_TYPE_LABEL[c.type] ?? c.type}</td>
                      <td>{c.pulseSec}</td>
                      <td>{c.idle === 'on' ? 'Activa' : 'Apagada'}</td>
                      <td>{linked(c.n).map((i) => inputLabel(io, i.n)).join(', ') || '—'}</td>
                    </>
                  )}
                  <td>
                    {last?.state == null ? <span className="muted">—</span> : (
                      <span>
                        <span className={`dot ${last.state === 'active' ? 'st-online' : 'st-offline'}`} /> {last.state === 'active' ? 'Activa' : 'En reposo'}
                      </span>
                    )}
                  </td>
                  <td>{last?.lastCommand ? <span>{ACTION_LABEL[last.lastCommand] ?? last.lastCommand} <span className="muted small">({fmt(last.ts)})</span></span> : <span className="muted">—</span>}</td>
                  <td>
                    <div className="row-actions">
                      <button className="btn small primary" disabled={!operate} onClick={() => onCommand(c.n, 'pulse')}>{c.type === 'lock' ? 'Abrir' : 'Pulso'}</button>
                      <button className="btn small" disabled={!operate} onClick={() => onCommand(c.n, 'on')}>Encender</button>
                      <button className="btn small" disabled={!operate} onClick={() => onCommand(c.n, 'off')}>Apagar</button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && <tr><td colSpan={io ? 9 : 5} className="muted">El dispositivo no tiene salidas.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="muted small">El estado actual lo informa el dispositivo; si no lo hace, se estima a partir del último comando enviado desde OmniGuard.</div>
    </div>
  );
}
