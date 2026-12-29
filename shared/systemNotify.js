// Avisos del sistema (API Notification) en la web y el escritorio. La preferencia se recuerda por equipo.
import { createGrouper, shouldNotify } from './notifications.mjs';

const KEY = 'omniguard-notify';
const grouper = createGrouper();
const open = new Map(); // tag -> Notification

const supported = () => typeof window !== 'undefined' && 'Notification' in window && window.isSecureContext;

function preference() {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
function remember(on) {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* sin almacenamiento */
  }
}

/** 'unsupported' | 'denied' | 'on' | 'off' */
export function notifyState() {
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return preference() && Notification.permission === 'granted' ? 'on' : 'off';
}

/** Activa o desactiva. Debe llamarse desde un clic: ahí el navegador pide permiso. */
export async function setNotifyEnabled(on) {
  if (!supported()) return notifyState();
  if (on && Notification.permission !== 'granted') await Notification.requestPermission();
  remember(on && Notification.permission === 'granted');
  return notifyState();
}

function show(tag, title, body, onClick) {
  try {
    const n = new Notification(title, { tag, body });
    n.onclick = () => {
      n.close();
      window.focus();
      window.omni?.focusWindow?.();
      onClick?.();
    };
    n.onclose = () => open.get(tag) === n && open.delete(tag);
    open.set(tag, n);
  } catch {
    /* el navegador no permite crear el aviso */
  }
}

const allowed = () =>
  supported() && shouldNotify({ enabled: preference(), permission: Notification.permission, hidden: document.visibilityState !== 'visible', focused: document.hasFocus() });

export function notifyAlarm(ev, onClick) {
  if (!allowed()) return;
  const { grouped, count } = grouper.add();
  if (!grouped) return show(`omniguard-alarm-${ev.id}`, 'Alarma nueva', ev.alarmName ?? `#${ev.id}`, onClick);
  for (const [tag, n] of open) if (tag.startsWith('omniguard-alarm-')) n.close();
  show('omniguard-alarms', 'Varias alarmas nuevas', `${count} alarmas en los últimos segundos. La última: ${ev.alarmName ?? `#${ev.id}`}`, onClick);
}

export function notifyCall(key, name) {
  if (allowed()) show(`omniguard-call-${key}`, 'Llamada entrante', name);
}

export function closeCallNotice(key) {
  open.get(`omniguard-call-${key}`)?.close();
}
