import { useEffect, useRef, useState } from 'react';
import { platform } from '../platform.js';
import { api, connectSocket } from '@app/api.js';
import { STATUS_LABEL, fmtDay } from '../components/credentials/common.jsx';
import { CredentialAvatar } from '../components/credentials/CredentialPhoto.jsx';

// Mini aplicación "Lector de tarjetas": lee los datos grabados en una tarjeta DESFire (solo lectura) y los compara con la
// base de datos. Lectores: PC/SC de esta PC (solo app de escritorio: window.omni.nfc) o dispositivos de acceso en línea.
// El servidor hace toda la criptografía con la clave de lectura; esta pantalla solo retransmite APDU y nunca ve claves.

const CRITICAL = new Set(['no_registrada', 'revocada', 'run_distinto', 'vencida', 'empresa_distinta', 'formato_antiguo', 'tarjeta_distinta']);

function Field({ k, v }) {
  return (
    <div>
      <div className="k">{k}</div>
      <div className="v">{v}</div>
    </div>
  );
}

function ResultCard({ r }) {
  const issues = r.discrepancies ?? [];
  const tone = issues.some((i) => CRITICAL.has(i.code)) ? 'bad' : issues.length ? 'warn' : 'ok';
  const m = r.match;
  const zoneText = (r.zoneNumbers ?? []).length
    ? r.zoneNumbers.map((n) => {
        const name = m?.cardZones?.find((z) => z.number === n)?.name;
        return name ? `${n} · ${name}` : String(n);
      }).join(', ')
    : '—';
  return (
    <div className={`reader-card ${tone}`}>
      <div className="reader-head">
        <span className="reader-no" title="N° de tarjeta">{r.credentialCode}</span>
        {m ? <span className="reader-person">{m.person}</span> : <span className="reader-person muted">Acreditación no registrada</span>}
        {m && <span className="cred-badge">{STATUS_LABEL[m.status] ?? m.status}</span>}
      </div>
      <div className="reader-body">
      {m && <CredentialAvatar id={m.credentialId} hasPhoto={m.hasPhoto} photoUpdatedAt={m.photoUpdatedAt} name={m.person} size={160} round={false} />}
      <div className="reader-grid">
        <Field k="RUN" v={r.runFormatted ?? <span className="muted">no disponible (formato v{r.layoutVersion})</span>} />
        <Field k="N° de empresa" v={r.companyNumber == null ? '—' : r.companyNumber === 0 ? 'sin empresa' : `${r.companyNumber}${m?.companyName ? ` · ${m.companyName}` : ''}`} />
        <Field k="Zonas" v={zoneText} />
        <Field k="Caducidad" v={r.layoutVersion === 2 ? (r.expiry ? fmtDay(r.expiry) : 'sin caducidad') : '—'} />
        <Field k="UID de la tarjeta" v={r.uid} />
        <Field k="Emisión · formato" v={`${r.issueCounter} · v${r.layoutVersion}`} />
      </div>
      </div>
      {m && (
        <div className="muted small">
          En el sistema: RUN {m.runFormatted ?? '—'} · vigencia {fmtDay(m.validFrom)} → {fmtDay(m.validTo)}
          {m.departmentName ? ` · ${m.departmentName}` : ''}
        </div>
      )}
      {issues.length === 0 ? (
        <div className="msg ok">Los datos de la tarjeta coinciden con el sistema.</div>
      ) : (
        <div className={`msg ${tone === 'bad' ? 'error' : 'warn'}`}>
          <b>Discrepancias</b>
          <ul className="reader-issues">{issues.map((i) => <li key={i.code}>{i.text}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

export default function CardReaderTask() {
  const nfc = platform.nfcPcsc ? window.omni.nfc : undefined;
  const [readers, setReaders] = useState(null); // null = cargando
  const [devices, setDevices] = useState([]);
  const [choice, setChoice] = useState('');
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sidRef = useRef(null);
  const handlerRef = useRef(null);
  const timerRef = useRef(null);

  const detach = () => {
    if (handlerRef.current) {
      connectSocket().off('nfc:op', handlerRef.current);
      handlerRef.current = null;
    }
  };

  useEffect(() => {
    api.get('/api/card-reader/encoders').then(setDevices).catch(() => setDevices([]));
    if (nfc) nfc.listReaders().then(setReaders).catch((e) => { setReaders([]); setError(e.message || 'No se pudo consultar PC/SC.'); });
    else setReaders([]);
    return () => {
      clearInterval(timerRef.current);
      detach();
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

  function attachRelay(socket) {
    detach();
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
      else throw new Error('Elija un lector.');
      const { sid } = await api.post('/api/card-reader/read', { encoder });
      sidRef.current = sid;
      setSession({ status: 'running', phase: 'waiting' });
      clearInterval(timerRef.current);
      timerRef.current = setInterval(async () => {
        try {
          const s = await api.get(`/api/card-reader/${sid}`, { silent: true });
          setSession(s);
          if (s.status !== 'running') {
            clearInterval(timerRef.current);
            detach();
          }
        } catch {
          /* reintenta */
        }
      }, 400);
    } catch (e) {
      setError(e.message);
      detach();
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (sidRef.current && running) await api.del(`/api/card-reader/${sidRef.current}`).catch(() => {});
  }
  const again = () => {
    setSession(null);
    setError('');
  };

  const noReader = readers !== null && !readers.length && !devices.some((d) => d.online);

  return (
    <div className="reader-root">
      <h2 className="cred-title">Lector de tarjetas</h2>
      <p className="muted">Acerque una tarjeta de acreditación para ver los datos grabados (N° de tarjeta, RUN, empresa, zonas y caducidad). Solo lectura: no modifica la tarjeta.</p>

      {!session && (
        <div className="reader-controls">
          <label>
            Lector
            <select value={choice} onChange={(e) => setChoice(e.target.value)} disabled={readers === null}>
              <option value="">— Elija —</option>
              {(readers ?? []).length > 0 && (
                <optgroup label="Lectores PC/SC de esta PC">
                  {readers.map((r) => <option key={r} value={`pcsc:${r}`}>{r}</option>)}
                </optgroup>
              )}
              {devices.length > 0 && (
                <optgroup label="Dispositivos de control de acceso">
                  {devices.map((d) => <option key={d.id} value={`device:${d.id}`} disabled={!d.online}>{d.name}{d.online ? '' : ' (sin conexión)'}</option>)}
                </optgroup>
              )}
            </select>
          </label>
          <button className="btn primary reader-big" disabled={busy || !choice} onClick={start}>Leer tarjeta</button>
        </div>
      )}
      {!session && noReader && (
        <div className="msg warn">
          No hay lectores disponibles. {nfc ? 'Conecte un lector PC/SC compatible con DESFire o ponga en línea un dispositivo de acceso.' : 'Use la aplicación de escritorio con un lector PC/SC, o ponga en línea un dispositivo de acceso con lector NFC.'}
        </div>
      )}
      {error && <div className="msg error">{error}</div>}

      {running && (
        <div className="reader-wait">
          {session.phase === 'reading' ? 'Leyendo la tarjeta… no la retire.' : 'Acerque la tarjeta al lector…'}
          <div style={{ marginTop: 12 }}><button className="btn" onClick={cancel}>Cancelar</button></div>
        </div>
      )}
      {session?.status === 'error' && (
        <>
          <div className="msg error"><b>No se pudo leer la tarjeta.</b><div>{session.error?.message}</div></div>
          <div><button className="btn primary reader-big" onClick={again}>Leer otra</button></div>
        </>
      )}
      {session?.status === 'done' && (
        <>
          <ResultCard r={session.result} />
          <div className="muted small">{session.encoder}</div>
          <div><button className="btn primary reader-big" onClick={again}>Leer otra</button></div>
        </>
      )}
    </div>
  );
}
