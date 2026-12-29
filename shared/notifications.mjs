// Avisos del sistema: decidir y agrupar. Lógica pura, probada desde server/test/ui-notify.test.js.

/** Alarma nueva que hoy hace sonar o abre la alarma a quien la recibe (sonido configurado o protocolo). */
export function alarmNotifies(ev) {
  if (!ev || ev.id == null || ev.state !== 'active' || ev.status !== 'new') return false;
  const sounds = !!ev.sound?.file && ev.sound.mode !== 'none';
  return sounds || !!ev.protocolId;
}

/** Solo si el usuario los activó, el permiso está concedido y la ventana está oculta o sin foco. */
export const shouldNotify = ({ enabled, permission, hidden, focused }) => !!enabled && permission === 'granted' && (!!hidden || !focused);

/** Más de `limit` avisos dentro de `windowMs` se agrupan. add() devuelve { grouped, count }. */
export function createGrouper({ limit = 3, windowMs = 10_000 } = {}) {
  let times = [];
  return {
    add(now = Date.now()) {
      times = times.filter((t) => now - t < windowMs);
      times.push(now);
      return { grouped: times.length > limit, count: times.length };
    },
  };
}
