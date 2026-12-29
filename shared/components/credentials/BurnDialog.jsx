import { useEffect, useRef, useState } from 'react';
import { platform } from '../../platform.js';
import { api, connectSocket } from '@app/api.js';
import { Modal } from './common.jsx';
import { padNo } from '../../credentialFormat.js';

const ICON = { running: '…', ok: '✓', error: '✗' };

/**
 * Grabación (o borrado de tarjeta) de una acreditación.
 * Codificadores: lectores PC/SC de esta PC (solo app de escritorio: window.omni.nfc) o dispositivos de acceso en línea.
 * Las claves nunca llegan aquí: el servidor hace toda la criptografía y esta ventana solo retransmite APDU (PC/SC).
 */
export default function BurnDialog({ credential, kind = 'burn', onClose }) {
  const nfc = platform.nfcPcsc ? window.omni.nfc : undefined;
  const [readers, setReaders] = useState(null); // null = cargando
  const [devices, setDevices] = useState([]);
  const [choice, setChoice] = useState('');
  const [wipe, setWipe] = useState(true);
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sidRef = useRef(null);
  const handlerRef = useRef(null);
  const timerRef = useRef(null);

  useEffect(() => {
    api.get('/api/credentials/encoders').then(setDevices).catch(() => setDevices([]));
    if (nfc) nfc.listReaders().then((r) => { setReaders(r); }).catch((e) => { setReaders([]); setError(e.message || 'No se pudo consultar PC/SC.'); });
    else setReaders([]);
    return () => {
      clearInterval(timerRef.current);
      if (handlerRef.current) connectSocket().off('nfc:op', handlerRef.current);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (choice || readers === null) return;
    if (readers.length) setChoice(`pcsc:${readers[0]}`);
    else {
      const d = devices.find((x) => x.online);
      if (d) setChoice(`device:${d.id}`);
    }
  }, [readers, devices, choice]);

  const running = session?.status === 'running';
  const finished = session && session.status !== 'running';

  function attachRelay(socket) {
    const handler = async (m, ack) => {
      try {
        if (m.op === 'detect') ack({ ok: true, ...(await nfc.waitCard(m.reader, m.timeoutMs)) });
        else if (m.op === 'apdu') ack({ ok: true, resp: await nfc.transmit(m.reader, m.apdu) });
        else {
          await nfc.release(m.reader);
          ack({ ok: true });
        }
      } catch (e) {
        ack({ ok: false, error: e?.message || 'Error del lector PC/SC.' });
      }
    };
    handlerRef.current = handler;
    socket.on('nfc:op', handler);
  }

  async function start() {
    setError('');
    setBusy(true);
    try {
      let encoder;
      if (choice.startsWith('pcsc:')) {
        const socket = connectSocket();
        if (!socket.connected) throw new Error('Sin conexión en tiempo real con el servidor. Reintente en unos segundos.');
        attachRelay(socket);
        encoder = { type: 'pcsc', clientId: socket.id, reader: choice.slice(5) };
      } else if (choice.startsWith('device:')) encoder = { type: 'device', deviceId: Number(choice.slice(7)) };
      else throw new Error('Elija un codificador.');
      const url = kind === 'burn' ? `/api/credentials/${credential.id}/burn` : `/api/credentials/${credential.id}/revoke`;
      const { sid } = await api.post(url, kind === 'burn' ? { encoder } : { wipeCard: true, encoder });
      sidRef.current = sid;
      setSession({ status: 'running', steps: [] });
      clearInterval(timerRef.current);
      timerRef.current = setInterval(async () => {
        try {
          const s = await api.get(`/api/credentials/burn/${sid}`, { silent: true });
          setSession(s);
          if (s.status !== 'running') clearInterval(timerRef.current);
        } catch {
          /* reintenta */
        }
      }, 500);
    } catch (e) {
      setError(e.message);
      if (handlerRef.current) connectSocket().off('nfc:op', handlerRef.current);
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (sidRef.current && running) await api.del(`/api/credentials/burn/${sidRef.current}`).catch(() => {});
  }
  const close = () => {
    clearInterval(timerRef.current);
    onClose(!!finished);
  };

  const noEncoder = readers !== null && !readers.length && !devices.some((d) => d.online);
  const detecting = running && session?.steps?.some((s) => s.step === 'detect' && s.status === 'running');
  const noRun = kind === 'burn' && !credential.run;
  const title = kind === 'burn' ? 'Grabar credencial' : 'Revocar y borrar la tarjeta';

  return (
    <Modal
      title={`${title} · N° ${padNo(credential.credentialNumber)}`}
      onClose={close}
      locked={running}
      footer={
        <>
          {!session && (
            <button className="btn primary" disabled={busy || !choice || noRun} onClick={start}>
              {kind === 'burn' ? 'Grabar' : 'Borrar tarjeta y revocar'}
            </button>
          )}
          {running && <button className="btn" onClick={cancel}>Cancelar</button>}
          <button className="btn" onClick={close} disabled={running}>{finished ? 'Cerrar' : 'Ahora no'}</button>
        </>
      }
    >
      <div className="cred-person">{credential.firstName} {credential.lastNames}</div>
      {!session && (
        <div className="form">
          <label>
            Codificador
            <select value={choice} onChange={(e) => setChoice(e.target.value)} disabled={readers === null}>
              <option value="">— Elija —</option>
              {(readers ?? []).length > 0 && (
                <optgroup label="Lectores PC/SC de esta PC">
                  {readers.map((r) => <option key={r} value={`pcsc:${r}`}>{r}</option>)}
                </optgroup>
              )}
              {devices.length > 0 && (
                <optgroup label="Dispositivos de control de acceso">
                  {devices.map((d) => (
                    <option key={d.id} value={`device:${d.id}`} disabled={!d.online}>{d.name}{d.online ? '' : ' (sin conexión)'}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          {noEncoder && (
            <div className="msg warn">
              No hay codificadores disponibles.{' '}
              {nfc ? 'Conecte un lector PC/SC compatible con tarjetas DESFire o ponga en línea un dispositivo de acceso.' : 'Use la aplicación de escritorio con un lector PC/SC, o ponga en línea un dispositivo de acceso con lector NFC.'}
            </div>
          )}
          {kind === 'revoke' && (
            <div className="msg warn">Se borrará la aplicación de esta credencial en la tarjeta (requiere la clave PICC). La credencial quedará revocada.</div>
          )}
          {kind === 'burn' && credential.status === 'needs_reburn' && (
            <div className="muted small">Esta credencial cambió (RUN, empresa, zonas o caducidad) y debe regrabarse con la misma tarjeta.</div>
          )}
        </div>
      )}
      {noRun && !session && <div className="msg warn">Esta acreditación no tiene RUN: edítela e ingréselo antes de grabar la tarjeta.</div>}
      {error && <div className="msg error">{error}</div>}
      {detecting && <div className="msg cred-hint">Acerque la tarjeta al lector y no la retire hasta que termine…</div>}
      {session && (
        <ul className="cred-steps">
          {session.steps.map((s) => (
            <li key={s.step} className={`s-${s.status}`}>
              <span className="ico">{ICON[s.status] ?? '•'}</span>
              <span className="lbl">{s.label}</span>
              {s.status === 'error' && s.message && <div className="small err">{s.message}</div>}
            </li>
          ))}
        </ul>
      )}
      {session?.status === 'done' && (
        <div className="msg ok">
          {kind === 'burn' ? 'Credencial grabada correctamente.' : session.result?.deleted ? 'Aplicación borrada de la tarjeta; credencial revocada.' : 'La tarjeta no tenía la aplicación; credencial revocada.'}
          <div className="mono small">UID de la tarjeta: {session.result?.uid}{kind === 'burn' ? ` · emisión N° ${session.result?.issueCounter}` : ''}</div>
          {session.result?.randomUidSet && <div className="small">Se activó el UID aleatorio (irreversible).</div>}
          {kind === 'burn' && session.result?.written && (
            <div className="cred-written">
              <div className="lbl">Datos grabados en la tarjeta</div>
              <dl>
                <dt>N° de tarjeta</dt><dd className="mono">{session.result.written.credentialCode}</dd>
                <dt>RUN</dt><dd className="mono">{session.result.written.runFormatted}</dd>
                <dt>Empresa N°</dt><dd className="mono">{session.result.written.companyNumber || '—'}{session.result.written.companyName ? ` · ${session.result.written.companyName}` : ''}</dd>
                <dt>Zonas</dt><dd className="mono">{session.result.written.zones.join(', ') || '—'}</dd>
                <dt>Caducidad</dt><dd className="mono">{session.result.written.expiry ? session.result.written.expiry.split('-').reverse().join('/') : 'sin caducidad'}</dd>
              </dl>
            </div>
          )}
        </div>
      )}
      {session?.status === 'error' && (
        <div className="msg error">
          <b>Falló en el paso «{session.error?.stepLabel ?? session.error?.step ?? '—'}».</b>
          <div>{session.error?.message}</div>
          <div className="small">Puede reintentar: el proceso es seguro de repetir con la misma tarjeta.</div>
        </div>
      )}
    </Modal>
  );
}
