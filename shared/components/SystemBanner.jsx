import { useCallback, useEffect, useState } from 'react';
import { api, fmtDate } from '@app/api.js';
import { useAuth } from '@app/auth.jsx';
import { useLive } from './hooks.jsx';
import { tlsBannerLines } from '../tls.mjs';

const REFRESH_MS = 5 * 60 * 1000;

const LINK = { backup: 'Ir a Respaldo', security: 'Ir a Seguridad' };

/**
 * Franja global de salud del sistema (mismo estilo que la de licencia). Administradores: disco en aviso o crítico y
 * respaldo fallido o atrasado, con enlace a Respaldo; puertos, HTTPS y certificado propio, con enlace a Seguridad. Quien lee video: solo si la grabación está detenida.
 */
export default function SystemBanner({ onOpen }) {
  const { user, can } = useAuth();
  const [health, setHealth] = useState(null);
  const load = useCallback(() => api.get('/api/system/health', { silent: true }).then(setHealth).catch(() => {}), []);
  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  // HTTPS todavía abriendo: se vuelve a consultar en unos segundos (al reconectar ya consulta useLive).
  useEffect(() => {
    if (!health?.https?.starting) return undefined;
    const t = setTimeout(load, 3000);
    return () => clearTimeout(t);
  }, [health, load]);
  useLive(['system:health', 'backup:status'], load);
  useLive(['config:changed'], (ev) => (!ev || ev.module === 'backup') && load());

  if (!health) return null;
  const isAdmin = !!user?.roles?.includes('Administrador');
  const lines = [];
  if (isAdmin) {
    if (health.level === 'critical')
      lines.push({ key: 'disk', bad: true, text: health.recordingPaused ? 'Disco casi lleno: se detuvo la grabación local.' : 'Disco casi lleno.' });
    else if (health.level === 'warning') lines.push({ key: 'disk', text: 'Queda poco espacio en el disco del servidor.' });
    const b = health.backup;
    if (b?.alert === 'failed') lines.push({ key: 'backup', bad: true, text: `El último respaldo falló (${fmtDate(b.lastError?.at)}).` });
    else if (b?.alert === 'stale') lines.push({ key: 'backup', text: b.lastOk ? `El último respaldo correcto es del ${fmtDate(b.lastOk.at)}.` : 'Todavía no hay ningún respaldo correcto.' });
    lines.push(...tlsBannerLines(health).map((l) => ({ ...l, view: 'security' })));
  } else if (health.recordingPaused && can('video', 'read')) {
    lines.push({ key: 'rec', bad: true, text: 'Grabación detenida: disco casi lleno' });
  }
  return lines.map((l) => (
    <div key={l.key} className={`license-banner ${l.bad ? 'expired' : 'expiring'}`} role="status">
      <span>{l.text}</span>
      {isAdmin && onOpen && (
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault();
            onOpen(l.view ?? 'backup');
          }}
        >
          {LINK[l.view ?? 'backup']}
        </a>
      )}
    </div>
  ));
}
