const KEY = 'omnicontrol-theme';
const listeners = new Set();

export function getTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(KEY, theme); } catch { /* ignore */ }
  listeners.forEach((fn) => fn(theme));
}

export function initTheme() {
  let theme = null;
  try { theme = localStorage.getItem(KEY); } catch { /* ignore */ }
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.dataset.theme = theme;
  initPalette();
}

export function subscribeTheme(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/* Paleta de marca: 'red' (actual, por defecto) o 'blue' (negro con acentos azules). Atributo data-palette en <html>. */
const PALETTE_KEY = 'omnicontrol-palette';
const paletteListeners = new Set();

/* Paleta fija de build (OMNIGUARD_PALETTE=red|blue, inyectada por Vite). En tests/node no existe: sin paleta fija. */
export const FIXED_PALETTE = (typeof __OMNIGUARD_FIXED_PALETTE__ !== 'undefined')
  ? (__OMNIGUARD_FIXED_PALETTE__ === 'blue' ? 'blue' : 'red')
  : null;

export function getPalette() {
  if (FIXED_PALETTE) return FIXED_PALETTE;
  return document.documentElement.dataset.palette === 'blue' ? 'blue' : 'red';
}

export function setPalette(palette) {
  if (FIXED_PALETTE) return;
  const p = palette === 'blue' ? 'blue' : 'red';
  document.documentElement.dataset.palette = p;
  try { localStorage.setItem(PALETTE_KEY, p); } catch { /* ignore */ }
  paletteListeners.forEach((fn) => fn(p));
}

export function initPalette() {
  if (FIXED_PALETTE) { document.documentElement.dataset.palette = FIXED_PALETTE; return; }
  let p = null;
  try { p = localStorage.getItem(PALETTE_KEY); } catch { /* ignore */ }
  document.documentElement.dataset.palette = p === 'blue' ? 'blue' : 'red';
}

export function subscribePalette(fn) {
  paletteListeners.add(fn);
  return () => paletteListeners.delete(fn);
}
