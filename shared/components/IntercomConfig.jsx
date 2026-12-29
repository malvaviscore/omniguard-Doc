import { useEffect, useState } from 'react';
import { api } from '@app/api.js';

// Pestaña de configuración de un dispositivo Intercomunicador (config JSON del dispositivo, ver contrato Fase 3B §3).

export const DOOR_MODES = { none: 'Sin apertura de puerta', dtmf: 'Enviar tono DTMF al equipo', output: 'Pulso en una salida de un dispositivo', access_door: 'Abrir una puerta de control de acceso' };
export const RING_MODES = { alarm: 'Destinatarios de la alarma', roles: 'Operadores de los roles elegidos', users: 'Operadores elegidos', everyone: 'Todos los operadores conectados' };

export const emptyIntercomConfig = () => ({
  extension: '', cameraId: null, door: { mode: 'none', dtmf: '#1', deviceId: null, output: null, doorDeviceId: null },
  alarmId: null, ring: { mode: 'everyone', roleIds: [], userIds: [] }, ringSeconds: null, paging: false, autoAnswerHeader: 'Call-Info: answer-after=0',
});

/** Config lista para enviar (sin campos de solo lectura). */
export function intercomPayload(config) {
  const c = { ...emptyIntercomConfig(), ...(config ?? {}) };
  delete c.sipSecret;
  delete c.hasSipSecret;
  const n = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
  return {
    extension: String(c.extension ?? '').trim(),
    cameraId: n(c.cameraId),
    door: {
      mode: c.door?.mode ?? 'none',
      dtmf: String(c.door?.dtmf ?? '#1'),
      deviceId: n(c.door?.deviceId),
      output: n(c.door?.output),
      doorDeviceId: n(c.door?.doorDeviceId),
    },
    alarmId: n(c.alarmId),
    ring: { mode: c.ring?.mode ?? 'everyone', roleIds: (c.ring?.roleIds ?? []).map(Number), userIds: (c.ring?.userIds ?? []).map(Number) },
    ringSeconds: n(c.ringSeconds),
    paging: !!c.paging,
    autoAnswerHeader: String(c.autoAnswerHeader ?? ''),
  };
}

const toggle = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
const arr = (v) => (Array.isArray(v) ? v : []);

const SIP_CLAVE_RE = /^[\x21-\x7e]{8,64}$/; // misma regla que el servidor

/** Contraseña SIP escrita por el usuario. */
function SipPassword({ label, value, onChange, disabled, extension }) {
  const [ver, setVer] = useState(false);
  return (
    <>
      <label>
        {label}
        <input type={ver ? 'text' : 'password'} disabled={disabled} maxLength={64} value={value} autoComplete="new-password" spellCheck={false} onChange={(e) => onChange(e.target.value)} />
      </label>
      <label className="check"><input type="checkbox" checked={ver} onChange={(e) => setVer(e.target.checked)} /> Mostrar</label>
      {value && !SIP_CLAVE_RE.test(value) && <div className="msg-inline error" role="alert">De 8 a 64 caracteres: letras sin acentos, números o símbolos, sin espacios.</div>}
      {value && value === String(extension) && <div className="msg-inline error" role="alert">No puede ser igual a la extensión.</div>}
    </>
  );
}

export default function IntercomConfig({ draft, setDraft, ro, isNew, devices, cameras, canManage, secretOnce, onRegenerate, onSaveSecret, hostInfo }) {
  const cfg = { ...emptyIntercomConfig(), ...(draft.config ?? {}) };
  const door = cfg.door ?? {};
  const ring = cfg.ring ?? {};
  const [lists, setLists] = useState({ alarms: [], roles: [], users: [] });
  const [copied, setCopied] = useState(false);
  const [clave, setClave] = useState(''); // contraseña nueva de un intercomunicador ya creado
  const [guardando, setGuardando] = useState(false);
  useEffect(() => setClave(''), [draft.id]);

  useEffect(() => {
    let off = false;
    const get = (u) => api.get(u, { silent: true }).then(arr).catch(() => []);
    Promise.all([get('/api/alarms'), get('/api/roles'), get('/api/alarm-events/assignees')]).then(([alarms, roles, users]) => {
      if (!off) setLists({ alarms, roles, users });
    });
    return () => {
      off = true;
    };
  }, []);

  const patch = (p) => setDraft({ ...draft, config: { ...cfg, ...p } });
  const patchDoor = (p) => patch({ door: { ...door, ...p } });
  const patchRing = (p) => patch({ ring: { ...ring, ...p } });
  const numOrNull = (v) => (v === '' ? null : Number(v));
  const outputsDevices = devices.filter((d) => d.category !== 'intercom' && d.category !== 'cctv');
  const accessDevices = devices.filter((d) => d.category === 'access');
  const doorOutDev = devices.find((d) => d.id === door.deviceId);
  const outCount = Math.max(Number(doorOutDev?.outputs ?? 0), Number(door.output ?? 0), 8);

  async function copy() {
    try {
      await navigator.clipboard.writeText(secretOnce.value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* el usuario puede seleccionarla a mano */
    }
  }

  async function guardarClave() {
    setGuardando(true);
    if (await onSaveSecret(clave)) setClave('');
    setGuardando(false);
  }

  return (
    <div className="form">
      {secretOnce && (
        <div className="msg warn" role="status">
          <div><strong>Contraseña SIP generada.</strong> Se muestra solo esta vez: cópiela y cárguela en el equipo.</div>
          <div className="inline-fields">
            <code className="mono" style={{ userSelect: 'all' }}>{secretOnce.value}</code>
            <button type="button" className="btn small" onClick={copy}>{copied ? 'Copiada' : 'Copiar'}</button>
          </div>
        </div>
      )}
      <label>
        Extensión (2 a 8 dígitos; es también el usuario SIP)
        <input disabled={ro} inputMode="numeric" maxLength={8} value={cfg.extension} onChange={(e) => patch({ extension: e.target.value.replace(/\D/g, '') })} placeholder="1001" />
      </label>
      {isNew && (
        <SipPassword label="Contraseña SIP (la misma que en el equipo; vacía = generar una)" value={draft.sipPassword ?? ''} onChange={(v) => setDraft({ ...draft, sipPassword: v })} disabled={ro} extension={cfg.extension} />
      )}
      {!isNew && (
        <div className="info">
          <div>Contraseña SIP: {draft.config?.hasSipSecret ? 'configurada (no se puede volver a ver)' : 'sin generar'}</div>
          {canManage && !ro && (
            <>
              <SipPassword label="Contraseña nueva (la misma que en el equipo)" value={clave} onChange={setClave} disabled={guardando} extension={draft.config?.extension} />
              <div>
                <button type="button" className="btn small" disabled={guardando || !SIP_CLAVE_RE.test(clave) || clave === String(draft.config?.extension)} onClick={guardarClave}>Guardar contraseña</button>
              </div>
            </>
          )}
          {canManage && (
            <div>
              <button type="button" className="btn small" disabled={ro} onClick={onRegenerate}>Regenerar contraseña</button>{' '}
              <span className="muted small">El equipo dejará de registrarse hasta que se le cargue la nueva.</span>
            </div>
          )}
        </div>
      )}
      <div className="info">
        <div>Datos para configurar el equipo:</div>
        <div>Servidor: <strong>{hostInfo.host || '(definir en Telefonía)'}</strong> · Puerto: <strong>{hostInfo.port}</strong> (UDP)</div>
        <div>Usuario: <strong>{cfg.extension || '—'}</strong> · Transporte UDP · G.711 (µ-law / A-law) · DTMF RFC 4733</div>
      </div>

      <label>
        Cámara asociada (se muestra al llamar)
        <select disabled={ro} value={cfg.cameraId ?? ''} onChange={(e) => patch({ cameraId: numOrNull(e.target.value) })}>
          <option value="">(ninguna)</option>
          {cameras.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>

      <label>
        Apertura de puerta
        <select disabled={ro} value={door.mode ?? 'none'} onChange={(e) => patchDoor({ mode: e.target.value })}>
          {Object.entries(DOOR_MODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      {door.mode === 'dtmf' && (
        <label>
          Tono DTMF
          <input disabled={ro} maxLength={8} value={door.dtmf ?? ''} onChange={(e) => patchDoor({ dtmf: e.target.value })} placeholder="#1" />
        </label>
      )}
      {door.mode === 'output' && (
        <>
          <label>
            Dispositivo con la salida
            <select disabled={ro} value={door.deviceId ?? ''} onChange={(e) => patchDoor({ deviceId: numOrNull(e.target.value) })}>
              <option value="">(elegir dispositivo)</option>
              {outputsDevices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label>
            Salida (se activa con un pulso)
            <select disabled={ro} value={door.output ?? ''} onChange={(e) => patchDoor({ output: numOrNull(e.target.value) })}>
              <option value="">(elegir salida)</option>
              {Array.from({ length: outCount }, (_, i) => i + 1).map((o) => <option key={o} value={o}>Salida {o}</option>)}
            </select>
          </label>
        </>
      )}
      {door.mode === 'access_door' && (
        <label>
          Puerta de control de acceso
          <select disabled={ro} value={door.doorDeviceId ?? ''} onChange={(e) => patchDoor({ doorDeviceId: numOrNull(e.target.value) })}>
            <option value="">(elegir puerta)</option>
            {accessDevices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
      )}

      <label>
        Alarma a activar al recibir una llamada (opcional)
        <select disabled={ro} value={cfg.alarmId ?? ''} onChange={(e) => patch({ alarmId: numOrNull(e.target.value) })}>
          <option value="">(ninguna)</option>
          {lists.alarms.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>

      <label>
        ¿A quién suena la llamada?
        <select disabled={ro} value={ring.mode ?? 'everyone'} onChange={(e) => patchRing({ mode: e.target.value })}>
          {Object.entries(RING_MODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      {ring.mode === 'alarm' && !cfg.alarmId && <div className="msg warn">Sin alarma asociada, la llamada suena a todos los operadores conectados.</div>}
      {ring.mode === 'roles' && (
        <div className="cam-pick-list">
          {lists.roles.length === 0 && <div className="muted small">No hay roles disponibles (hace falta permiso de escritura en Usuarios).</div>}
          {lists.roles.map((r) => (
            <label key={r.id} className="check">
              <input type="checkbox" disabled={ro} checked={arr(ring.roleIds).includes(r.id)} onChange={() => patchRing({ roleIds: toggle(arr(ring.roleIds), r.id) })} />
              {r.name}
            </label>
          ))}
        </div>
      )}
      {ring.mode === 'users' && (
        <div className="cam-pick-list">
          {lists.users.length === 0 && <div className="muted small">No hay usuarios disponibles.</div>}
          {lists.users.map((u) => (
            <label key={u.id} className="check">
              <input type="checkbox" disabled={ro} checked={arr(ring.userIds).includes(u.id)} onChange={() => patchRing({ userIds: toggle(arr(ring.userIds), u.id) })} />
              {u.username ?? u.name}
            </label>
          ))}
        </div>
      )}

      <label>
        Segundos de timbre (vacío = valor global)
        <input disabled={ro} type="number" min={5} max={120} value={cfg.ringSeconds ?? ''} onChange={(e) => patch({ ringSeconds: numOrNull(e.target.value) })} />
      </label>

      <label className="check">
        <input type="checkbox" disabled={ro} checked={!!cfg.paging} onChange={(e) => patch({ paging: e.target.checked })} />
        Zona de megafonía (acepta «Reproducir audio»)
      </label>
      {cfg.paging && (
        <label>
          Cabecera de contestación automática
          <input disabled={ro} value={cfg.autoAnswerHeader ?? ''} onChange={(e) => patch({ autoAnswerHeader: e.target.value })} />
        </label>
      )}
    </div>
  );
}
