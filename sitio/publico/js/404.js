// Vigi busca la página: sigue el puntero, ilumina los números y saluda cuando se elige una salida.
// Sin WebGL, sin aceleración gráfica o con «reducir movimiento» queda la imagen fija.
import { crearVigi } from './vigi.js';

const caja = document.querySelector('.vigi');
const lienzo = caja.querySelector('canvas');
const foto = caja.querySelector('img');
const cuatros = [...document.querySelectorAll('.cuatro')];
const quieto = matchMedia('(prefers-reduced-motion: reduce)');
const DESCANSO = 30_000; // sin actividad deja de dibujar, para no gastar batería

async function empezar() {
  if (quieto.matches) return;
  const dibujar = await crearVigi(lienzo);
  if (!dibujar) return;
  let escala = Math.min((devicePixelRatio || 1) * 1.5, 2); // dibuja de más para suavizar los bordes
  let puntero = null, contento = 0, visible = true, activo = 0, pedido = 0, antes = 0, lentos = 0, cuadros = 0, reloj = 0;
  const v = { x: 0, y: 0, feliz: 0 };

  const medir = () => {
    const lado = Math.max(120, Math.round(caja.clientWidth * escala));
    if (lienzo.width !== lado) lienzo.width = lienzo.height = lado;
  };
  const rendirse = () => {
    cancelAnimationFrame(pedido);
    pedido = -1;
    lienzo.hidden = true;
    foto.hidden = false;
  };
  const cuadro = (ahora) => {
    pedido = 0;
    const paso = ahora - antes;
    if (paso < 30) return seguir();
    antes = ahora;
    if (paso < 500) {
      reloj += Math.min(paso, 100) / 1000;
      // Equipo lento: menos resolución; si no alcanza, la imagen fija.
      if (paso > 60) lentos++;
      if (++cuadros === 30) {
        if (lentos > 15) {
          if (escala < 0.5) return rendirse();
          escala *= 0.65;
          medir();
        }
        cuadros = lentos = 0;
      }
    }
    const r = caja.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const recorrido = innerWidth * 0.4;
    const [tx, ty] = puntero
      ? [(puntero[0] - cx) / recorrido, (puntero[1] - cy) / recorrido]
      : [Math.sin(reloj * 1.1), 0.45 * Math.sin(reloj * 1.7)];
    const f = 1 - Math.exp(-Math.min(paso, 100) / 140);
    v.x += (Math.max(-1, Math.min(1, tx)) - v.x) * f;
    v.y += (Math.max(-1, Math.min(1, ty)) - v.y) * f;
    v.feliz += ((contento > ahora ? 1 : 0) - v.feliz) * f;
    dibujar(reloj, v);
    for (const c of cuatros) {
      const q = c.getBoundingClientRect();
      c.style.setProperty('--x', `${cx + v.x * r.width * 0.95 - q.left}px`);
      c.style.setProperty('--y', `${cy + v.y * r.height * 0.52 - q.top}px`);
    }
    if (lienzo.hidden) {
      lienzo.hidden = false;
      foto.hidden = true;
    }
    seguir();
  };
  const seguir = () => {
    if (!pedido && visible && !quieto.matches && performance.now() - activo < DESCANSO) pedido = requestAnimationFrame(cuadro);
  };
  const despertar = () => {
    activo = performance.now();
    seguir();
  };
  const saludar = (ms) => {
    contento = performance.now() + ms;
    despertar();
  };

  addEventListener('pointermove', (e) => { puntero = [e.clientX, e.clientY]; despertar(); }, { passive: true });
  addEventListener('pointerdown', (e) => { puntero = [e.clientX, e.clientY]; despertar(); }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { puntero = null; despertar(); });
  addEventListener('resize', () => { medir(); despertar(); });
  addEventListener('scroll', despertar, { passive: true });
  caja.addEventListener('click', () => saludar(2500));
  for (const a of document.querySelectorAll('.perdida a')) for (const e of ['pointerenter', 'focus']) a.addEventListener(e, () => saludar(1600));
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; despertar(); }).observe(caja);
  quieto.addEventListener('change', () => { if (quieto.matches) rendirse(); });
  lienzo.addEventListener('webglcontextlost', rendirse);
  medir();
  despertar();
}
empezar();
