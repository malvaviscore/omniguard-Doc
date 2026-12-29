// Lógica pura de las pestañas del shell (sin React): se prueba desde server/test.

/** ¿El evento pasó a cerrado mientras se lo estaba mirando? Sin estado previo (se abrió ya cerrado) no cuenta. */
export const justClosed = (prev, next) => !!prev && prev !== 'closed' && next === 'closed';

/**
 * Quita una pestaña. Si era la activa se va a la anterior, o a Inicio; si estaba en segundo plano la activa no cambia.
 * Devuelve el mismo objeto si la pestaña no estaba abierta.
 */
export function closeTab(state, view) {
  const i = state.tabs.indexOf(view);
  if (i === -1) return state;
  const tabs = state.tabs.filter((x) => x !== view);
  return { tabs, active: state.active === view ? (tabs[i - 1] ?? 'home') : state.active };
}

/** Incidencias que siguen abiertas en una lista recién cargada. */
export const openIncidents = (list) => list.filter((i) => i.state === 'open').length;
