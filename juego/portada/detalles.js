// detalles.js: distribución de las portadas de PS1 (franja negra, región, clasificación, código, banda curva con el
// emblema del estudio). El emblema, la clasificación y los sellos son propios; la franja nombra la consola en letra común.
function detalles() {
  const c = $('detalles').getContext('2d'), F = 336;
  const txt = (t, x, y, px, col = '#fff', al = 'center', w = 700, max) => { c.font = `${w} ${px}px R`; c.textAlign = al; c.fillStyle = col; c.fillText(t, x, y, max); };
  const rueda = (n, r1, r2) => { c.beginPath(); for (let i = 0; i < n; i++) { const r = i % 2 ? r1 : r2, a = i * 2 * Math.PI / n; c.lineTo(r * Math.cos(a), r * Math.sin(a)); } c.closePath(); };
  const elipse = (x, y, a, b, g, k) => { c.fillStyle = k; c.beginPath(); c.ellipse(x, y, a, b, g, 0, 7); c.fill(); };
  // cara de mapache: orejas, cabeza, antifaz, ojos y nariz
  const cara = (x, y, k, [o1, o2, cab, ant, ojo, nar]) => {
    c.save(); c.translate(x, y); c.scale(k, k);
    [[-1, o1], [1, o2]].forEach(([s, q]) => { c.fillStyle = q; c.beginPath(); c.moveTo(s * 74, -70); c.lineTo(s * 72, 4); c.lineTo(s * 14, -48); c.fill(); });
    elipse(0, 6, 76, 60, 0, cab); for (const s of [-1, 1]) elipse(s * 34, 0, 37, 23, s * .35, ant);
    for (const s of [-1, 1]) elipse(s * 27, -2, 10, 10, 0, ojo); elipse(0, 36, 14, 10, 0, nar); c.restore();
  };

  // banda azul de abajo, con rayas finas y filo metálico
  const curva = d => { c.moveTo(F, 2036 + d); c.quadraticCurveTo((F + S) / 2, 2206 + d, S, 2036 + d); };
  c.save(); c.beginPath(); curva(0); c.lineTo(S, S); c.lineTo(F, S); c.closePath(); c.clip();
  let g = c.createLinearGradient(0, 2036, 0, S); g.addColorStop(0, '#0b1f5c'); g.addColorStop(.5, '#16399c'); g.addColorStop(1, '#060d2a'); c.fillStyle = g; c.fillRect(F, 2000, S, 400);
  c.fillStyle = 'rgba(2,6,26,.42)'; for (let x = F; x < S; x += 18) c.fillRect(x, 2000, 8, 400); c.restore();
  g = c.createLinearGradient(F, 0, S, 0); g.addColorStop(0, '#5d6b8c'); g.addColorStop(.5, '#ffffff'); g.addColorStop(1, '#5d6b8c');
  c.lineWidth = 24; c.strokeStyle = '#050a1c'; c.beginPath(); curva(4); c.stroke(); c.lineWidth = 14; c.strokeStyle = g; c.beginPath(); curva(0); c.stroke();
  // emblema del estudio, en el centro
  c.save(); c.translate((F + S) / 2, 2160); g = c.createLinearGradient(-190, -190, 190, 190); g.addColorStop(0, '#f4f7ff'); g.addColorStop(.45, '#7d8aa8'); g.addColorStop(.6, '#dfe6f5'); g.addColorStop(1, '#4b5673');
  elipse(0, 0, 212, 212, 0, '#050a1c'); elipse(0, 0, 202, 202, 0, g); elipse(0, 0, 172, 172, 0, '#050a1c'); elipse(0, 0, 166, 166, 0, '#fff');
  escudo(c, 0, -42, 1.55); txt('OmniGuard', 0, 88, 58, '#16399c'); c.restore();
  // etiqueta de niveles y sello dorado, a los lados
  c.save(); c.translate(620, 2236); c.rotate(-.12); rueda(36, 118, 140); c.strokeStyle = '#0a0510'; c.lineWidth = 14; c.lineJoin = 'round'; c.stroke(); c.fillStyle = '#d42a2a'; c.fill();
  txt('15', 0, 28, 150); txt('NIVELES', 0, 75, 50, '#ffe28a'); c.restore();
  c.save(); c.translate(2116, 2236); c.scale(.88, .88); rueda(72, 148, 160); g = c.createLinearGradient(-150, -150, 150, 150); g.addColorStop(0, '#fff0b0'); g.addColorStop(.5, '#d9a436'); g.addColorStop(1, '#8a5d12');
  c.strokeStyle = '#050505'; c.lineWidth = 12; c.stroke(); c.fillStyle = g; c.fill(); c.strokeStyle = '#4a3005'; c.lineWidth = 5; for (const r of [134, 86]) { c.beginPath(); c.arc(0, 0, r, 0, 7); c.stroke(); }
  const arco = (t, abajo) => { for (let i = 0; i < t.length; i++) { c.save(); const a = (i - (t.length - 1) / 2) * .27; c.rotate(abajo ? -a : a); txt(t[i], 0, abajo ? 124 : -96, 42, '#3a2502'); c.restore(); } };
  arco('REVISADO', 0); arco('POR VIGI', 1); cara(0, 0, .72, ['#3a2502', '#3a2502', '#f6dd94', '#3a2502', '#fff', '#3a2502']); c.restore();

  // franja negra
  c.fillStyle = '#050505'; c.fillRect(0, 0, F, S); c.save(); c.translate(24, 0);
  // recuadro de arriba: emblema propio en los cuatro colores
  c.strokeStyle = '#fff'; c.lineWidth = 5; c.strokeRect(24, 48, 238, 240);
  cara(143, 146, 1.12, ['#f5c400', '#00ab9f', '#e60024', '#2456c8', '#fff', '#fff']); txt('PlayStation', 143, 268, 43, '#fff', 'center', 600);
  // región
  c.fillStyle = '#fff'; c.fillRect(22, 322, 134, 42); c.fillRect(162, 322, 102, 42);
  c.letterSpacing = '3px'; txt('NTSC', 90, 357, 42, '#050505'); txt('U/C', 214, 357, 42, '#050505'); c.letterSpacing = '0px';
  // nombre de la consola
  c.save(); c.translate(232, 1826); c.rotate(-Math.PI / 2); c.scale(1430 / (c.font = '600 310px R', c.measureText('PlayStation').width), 1); txt('PlayStation', 0, 0, 310, '#fff', 'left', 600); c.restore();
  // clasificación propia y código
  c.fillStyle = '#fff'; c.fillRect(16, 1912, 262, 376); c.fillStyle = '#050505'; c.fillRect(24, 1966, 246, 232);
  c.fillStyle = '#fff'; c.fillRect(30, 1972, 234, 220);
  txt('TODA LA', 147, 1957, 58, '#050505', 'center', 700, 240); cara(147, 2084, 1.36, ['#050505', '#050505', '#050505', '#fff', '#050505', '#fff']);
  txt('BANDA', 147, 2247, 62, '#050505', 'center', 700, 240); txt('SEGÚN VIGI', 147, 2281, 34, '#050505', 'center', 700, 240);
  txt('OMG-00015', 147, 2342, 46, '#fff', 'center', 600); c.restore();
}
