import { useCallback, useEffect, useState } from 'react';
import { api } from '@app/api.js';
import { platform } from '../../platform.js';
import { CLAVE_RE, generarClave } from './ariClave.mjs';

// Asistente «Conectar con Asterisk»: elige la contraseña ARI y la deja puesta en Asterisk (este equipo) y en OmniGuard.

const IPV4 = /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/;
const HOST = /^[A-Za-z0-9.\-:[\]]{1,253}$/; // misma regla que el servidor
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

export default function AriWizard({ form, dirty, canManage, rejected, onSaved }) {
  const [equipo, setEquipo] = useState(null); // respuesta de window.omni.asterisk.estado()
  const [abierto, setAbierto] = useState(false);
  const [clave, setClave] = useState('');
  const [repetir, setRepetir] = useState('');
  const [ver, setVer] = useState(false);
  const [host, setHost] = useState(null); // null: sin tocar, se propone uno
  const [trabajando, setTrabajando] = useState('');
  const [aviso, setAviso] = useState(null); // { kind, text }

  const consultar = useCallback(() => {
    if (!platform.asteriskSetup) return;
    window.omni.asterisk
      .estado()
      .then(setEquipo)
      .catch(() => setEquipo({ local: false, existe: false, ip: '' }));
  }, []);
  useEffect(() => {
    if (canManage) consultar();
  }, [canManage, consultar]);

  if (!canManage) {
    if (form.hasAriPassword && !rejected) return null;
    return <div className="muted small">Para conectar con Asterisk se necesita el privilegio «Gestionar telefonía».</div>;
  }

  const hostActual = host ?? (form.publicHost || equipo?.ip || '');
  const hostValido = !hostActual.trim() || HOST.test(hostActual.trim());
  const falta = !form.hasAriPassword || rejected;
  const visible = falta || abierto;
  const guiado = !!(platform.asteriskSetup && equipo?.local && equipo?.existe);
  const valida = CLAVE_RE.test(clave);
  const coincide = clave === repetir;
  const aMedias = !!(clave || repetir);
  const ocupado = !!trabajando;

  const limpiar = () => {
    setClave('');
    setRepetir('');
    setVer(false);
  };
  function generar() {
    const c = generarClave();
    setClave(c);
    setRepetir(c);
    setVer(true);
  }

  async function guardar(e) {
    e.preventDefault();
    if (!valida || !coincide || !hostValido || dirty || ocupado) return;
    setAviso(null);
    let cambiada = false;
    try {
      // Primero el permiso: si no se puede guardar en OmniGuard, no se toca Asterisk.
      setTrabajando('Comprobando permisos…');
      await api.get('/api/telephony/settings');
      setTrabajando('Cambiando la contraseña en Asterisk… Si Asterisk está arrancando, puede tardar unos minutos.');
      const r = await window.omni.asterisk.cambiarClave({ clave });
      if (!r.ok) {
        setAviso({ kind: 'error', text: r.message });
        return;
      }
      cambiada = true;
      setTrabajando('Guardando en OmniGuard…');
      const publicHost = hostActual.trim();
      await api.put('/api/telephony/settings', {
        ariUrl: 'http://127.0.0.1:8088',
        ariUser: 'omniguard',
        ariPassword: clave,
        enabled: true,
        ...(publicHost ? { publicHost } : {}),
      });
      cambiada = false;
      await window.omni.asterisk.confirmar().catch(() => {});
      setTrabajando('Probando la conexión…');
      const t = await api.post('/api/telephony/test', {});
      setAviso(
        t.ok
          ? { kind: 'ok', text: `Conexión correcta. Asterisk ${t.version ?? ''}` }
          : { kind: 'error', text: `La contraseña se guardó, pero no se pudo conectar: ${t.error ?? 'error desconocido'}` }
      );
      setAbierto(false);
      await onSaved();
    } catch (err) {
      let text = err.message;
      if (cambiada) {
        const d = await window.omni.asterisk.deshacer().catch(() => ({ ok: false }));
        text = `No se pudo guardar en OmniGuard: ${err.message} ${d.ok ? 'Asterisk volvió a la contraseña anterior.' : (d.message ?? 'No se pudo restaurar la contraseña anterior de Asterisk.')}`;
      }
      setAviso({ kind: 'error', text });
    } finally {
      limpiar();
      setTrabajando('');
    }
  }

  async function preparar() {
    setAviso(null);
    setTrabajando('Preparando… acepte el permiso de Windows. Puede tardar un minuto.');
    try {
      const r = await window.omni.asterisk.preparar({ host: hostActual.trim() });
      setAviso({ kind: r.ok ? 'ok' : r.codigo === 10 || r.codigo === 1223 ? 'warn' : 'error', text: r.message });
      if (r.ok) {
        // El servidor se reinicia: se reintenta hasta que vuelva.
        for (let i = 0; i < 10; i++) {
          await pausa(2000);
          try {
            await onSaved();
            break;
          } catch {
            /* todavía reiniciando */
          }
        }
        consultar();
        setTrabajando('Comprobando la conexión con Asterisk…');
        let conectado = false;
        for (let i = 0; i < 10 && !conectado; i++) {
          conectado = await api.get('/api/telephony/status', { silent: true }).then((s) => !!s.connected).catch(() => false);
          if (!conectado) await pausa(2000);
        }
        setAviso({ kind: conectado ? 'ok' : 'warn', text: `${r.message} ${conectado ? 'Asterisk conectado.' : 'Asterisk está arrancando; se conectará solo en un momento.'}` });
      }
    } catch (err) {
      setAviso({ kind: 'error', text: err.message });
    } finally {
      setTrabajando('');
    }
  }

  let explicacion = null;
  if (!platform.asteriskSetup)
    explicacion = 'En un servidor Linux, el instalador de Asterisk crea la contraseña y OmniGuard la toma sola al terminar. En Windows, elíjala desde la aplicación de escritorio en la PC del servidor.';
  else if (equipo && !equipo.local)
    explicacion = 'Para elegir la contraseña de Asterisk desde OmniGuard, hágalo en la PC del servidor: esta aplicación está conectada a otro equipo.';
  else if (equipo && !equipo.existe)
    explicacion = 'En este equipo no está el Asterisk de OmniGuard (OmniGuard-Asterisk). Para instalarlo use el instalador de OmniGuard.';

  return (
    <div className="info ari-wizard">
      {!visible ? (
        <div>
          <button type="button" className="btn" disabled={ocupado} onClick={() => { setAviso(null); setAbierto(true); }}>Cambiar contraseña ARI</button>
        </div>
      ) : (
        <>
          <h4>Conectar con Asterisk</h4>
          {rejected && <div className="msg warn" role="alert">Asterisk rechazó la contraseña ARI guardada.</div>}
          {platform.asteriskSetup && !equipo && <div className="muted small" role="status">Buscando Asterisk en este equipo…</div>}
          {explicacion && (
            <>
              <div>{explicacion}</div>
              <div className="muted small">Para conectar con otro Asterisk, escriba su dirección y su contraseña en «Configuración avanzada» y pulse «Aplicar».</div>
            </>
          )}
          {guiado && (
            <form className="form" onSubmit={guardar}>
              <label>
                Contraseña ARI nueva
                <input type={ver ? 'text' : 'password'} value={clave} maxLength={64} disabled={ocupado} autoFocus={abierto} autoComplete="new-password" spellCheck={false} onChange={(e) => setClave(e.target.value)} />
              </label>
              <label>
                Repetir la contraseña
                <input type={ver ? 'text' : 'password'} value={repetir} maxLength={64} disabled={ocupado} autoComplete="new-password" spellCheck={false} onChange={(e) => setRepetir(e.target.value)} />
              </label>
              <div className="inline-fields">
                <button type="button" className="btn" disabled={ocupado} onClick={generar}>Generar</button>
                <label className="check"><input type="checkbox" checked={ver} onChange={(e) => setVer(e.target.checked)} /> Mostrar</label>
              </div>
              <div className="muted small">De 12 a 64 caracteres: letras, números y ! @ # % + = . _ -</div>
              {clave && !valida && <div className="msg-inline error" role="alert">La contraseña no cumple las reglas.</div>}
              {repetir && !coincide && <div className="msg-inline error" role="alert">Las contraseñas no coinciden.</div>}
              <label>
                IP de este servidor para los intercomunicadores
                <input value={hostActual} disabled={ocupado} placeholder="Ej.: 192.168.1.10" onChange={(e) => setHost(e.target.value)} />
              </label>
              {!hostValido && <div className="msg-inline error" role="alert">Escriba una IP o un nombre de equipo válido.</div>}
              {dirty && <div className="msg warn">Hay cambios sin guardar: pulse «Aplicar» o «Cancelar» antes de continuar.</div>}
              <div className="inline-fields">
                <button type="submit" className="btn primary" disabled={ocupado || dirty || !valida || !coincide || !hostValido}>Guardar y conectar</button>
                {!falta && <button type="button" className="btn" disabled={ocupado} onClick={() => { limpiar(); setAbierto(false); }}>Cerrar</button>}
              </div>
            </form>
          )}
        </>
      )}
      {guiado && equipo.puedePreparar && (
        <>
          <div>
            <button type="button" className="btn" disabled={ocupado || dirty || aMedias || !IPV4.test(hostActual.trim())} onClick={preparar}>Preparar intercomunicadores</button>
          </div>
          <div className="muted small">Pide permiso de Windows, abre el firewall, crea la tarea que inicia Asterisk y reinicia el servidor unos segundos.</div>
        </>
      )}
      {trabajando && <div className="muted small" role="status">{trabajando}</div>}
      {aviso && <div className={`msg ${aviso.kind}`} role={aviso.kind === 'error' ? 'alert' : 'status'}>{aviso.text}</div>}
    </div>
  );
}
