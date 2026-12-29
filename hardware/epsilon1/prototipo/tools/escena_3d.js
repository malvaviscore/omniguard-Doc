// Escena 3D del prototipo EPSILON 1 (dos tiras de perforada + modulos reales).
// La inserta generar_3d.py dentro del HTML; DATA (placas y componentes) viene del generador del plano.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const P = 2.54, T = 1.6;              // paso y espesor de la perforada (mm)
const HF = 8.5, HM = 2.5;             // alto zocalo hembra y plastico del header macho
const YM = T + HF + HM;               // cara inferior de los modulos
const GAPX = 32;                      // separacion entre tiras
const boardX = {};
let acc = 0;
for (const k of Object.keys(DATA.placas)) { boardX[k] = acc; acc += DATA.placas[k].cols * P + GAPX; }
const hx = (pl, c) => boardX[pl] + (c - 0.5) * P;
const hz = (r) => (r - 0.5) * P;
const comp = Object.fromEntries(DATA.comps.map(c => [c.ref, c]));
const pin = (ref, lab) => { const c = comp[ref]; const p = c.pines.find(q => q[2] === lab); return [hx(c.placa, p[0]), hz(p[1])]; };

// ---------------------------------------------------------------- render
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe9edf2);
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 1, 5000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(-120, 260, 160);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -200, right: 200, top: 200, bottom: -200, near: 10, far: 800 });
sun.shadow.bias = -0.0004;
scene.add(sun);
const fill = new THREE.DirectionalLight(0xffffff, 0.6);
fill.position.set(200, 120, -150);
scene.add(fill);

const grupos = { base: new THREE.Group(), modulos: new THREE.Group(), etiquetas: new THREE.Group() };
Object.values(grupos).forEach(g => scene.add(g));
let destino = grupos.base;

// ---------------------------------------------------------------- utilidades
const mats = {};
function M(color, o = {}) {
  const k = color + JSON.stringify(o);
  if (!mats[k]) mats[k] = new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.55, metalness: 0 }, o));
  return mats[k];
}
const METAL = M(0xc9ccd1, { metalness: 0.9, roughness: 0.3 });
const ORO = M(0xd4af37, { metalness: 0.9, roughness: 0.3 });
const NEGRO = M(0x161616, { roughness: 0.6 });
const PLASTICO = M(0x111111, { roughness: 0.7 });

function add(mesh) { mesh.castShadow = true; mesh.receiveShadow = true; destino.add(mesh); return mesh; }
// caja por extremos (x0..x1, y0..y1, z0..z1); mat puede ser array de 6
function caja(x0, x1, y0, y1, z0, z1, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat);
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return add(m);
}
function cil(r, y0, y1, x, z, mat, seg = 24, r2 = r) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, y1 - y0, seg), mat);
  m.position.set(x, (y0 + y1) / 2, z);
  return add(m);
}
// cilindro entre dos puntos 3D
function tramo(a, b, r, mat, seg = 10) {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
  const L = va.distanceTo(vb);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, L, seg), mat);
  m.position.copy(va.clone().add(vb).multiplyScalar(0.5));
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
  return add(m);
}
// textura de canvas en mm: dibujar(ctx) con 1 unidad = 1 mm, origen en (x0, z0) de la cara
function tex(wmm, hmm, dibujar, ppm = 14) {
  const cv = document.createElement('canvas');
  cv.width = Math.ceil(wmm * ppm); cv.height = Math.ceil(hmm * ppm);
  const ctx = cv.getContext('2d');
  ctx.scale(ppm, ppm);
  dibujar(ctx);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
// PCB con cara superior dibujada
function pcb(x0, x1, z0, z1, y0, esp, color, dibujar, ppm) {
  const w = x1 - x0, d = z1 - z0;
  const t = tex(w, d, ctx => { ctx.fillStyle = color; ctx.fillRect(0, 0, w, d); dibujar && dibujar(ctx, w, d); }, ppm);
  const lado = M(color);
  const top = new THREE.MeshStandardMaterial({ map: t, roughness: 0.45 });
  return caja(x0, x1, y0, y0 + esp, z0, z1, [lado, lado, top, lado, lado, lado]);
}
function texto(ctx, s, x, y, h, color = '#fff', al = 'center', rot = 0, peso = '600') {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
  ctx.fillStyle = color; ctx.font = `${peso} ${h}px Arial`; ctx.textAlign = al; ctx.textBaseline = 'middle';
  ctx.fillText(s, 0, 0); ctx.restore();
}
function pad(ctx, x, y, r = 0.85, col = '#e8c35a') {
  ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
  ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(x, y, r * 0.5, 0, 7); ctx.fill();
}
function etiqueta(s, x, y, z) {
  const t = tex(60, 9, ctx => {
    ctx.fillStyle = 'rgba(20,24,32,0.82)'; ctx.beginPath(); ctx.roundRect(0.3, 0.3, 59.4, 8.4, 2); ctx.fill();
    texto(ctx, s, 30, 4.6, 4.6, '#fff', 'center', 0, '600');
  }, 10);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false }));
  sp.scale.set(26, 3.9, 1); sp.position.set(x, y, z); sp.renderOrder = 10;
  grupos.etiquetas.add(sp);
}

// ---------------------------------------------------------------- perforadas
for (const [k, pd] of Object.entries(DATA.placas)) {
  const x0 = boardX[k], w = pd.cols * P, d = pd.rows * P;
  const dib = ctx => {
    ctx.fillStyle = '#2f6e46'; ctx.fillRect(0, 0, w, d);
    for (let c = 0; c < pd.cols; c++) for (let r = 0; r < pd.rows; r++) pad(ctx, (c + .5) * P, (r + .5) * P, 0.95, '#cfd3d6');
  };
  const t = tex(w, d, dib, 16);
  const top = new THREE.MeshStandardMaterial({ map: t, roughness: 0.5, metalness: 0.1 });
  const lado = M(0xd8cf9e);
  caja(x0, x0 + w, 0, T, 0, d, [lado, lado, top, top, lado, lado]);
}

// ---------------------------------------------------------------- piezas genericas
function lineasDePines(ref) {
  const c = comp[ref], pins = c.pines;
  const cols = new Set(pins.map(p => p[0])), rows = new Set(pins.map(p => p[1]));
  const grupos = new Map();
  const horiz = cols.size >= rows.size;
  for (const p of pins) { const k = horiz ? p[1] : p[0]; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(p); }
  return [...grupos.values()].map(g => {
    const xs = g.map(p => hx(c.placa, p[0])), zs = g.map(p => hz(p[1]));
    return [Math.min(...xs) - P / 2, Math.max(...xs) + P / 2, Math.min(...zs) - P / 2, Math.max(...zs) + P / 2];
  });
}
function zocalos(ref) {
  for (const [x0, x1, z0, z1] of lineasDePines(ref)) {
    destino = grupos.base;
    caja(x0 + .1, x1 - .1, T, T + HF, z0 + .1, z1 - .1, PLASTICO);
    destino = grupos.modulos;
    caja(x0 + .1, x1 - .1, T + HF, YM, z0 + .1, z1 - .1, PLASTICO);
    const c = comp[ref];
    for (const p of c.pines) {
      const x = hx(c.placa, p[0]), z = hz(p[1]);
      if (x > x0 && x < x1 && z > z0 && z < z1) caja(x - .32, x + .32, T + HF - 0.5, YM + 2.2, z - .32, z + .32, ORO);
    }
  }
  destino = grupos.base;
}
const BANDAS = { '10k': ['#7a4b21', '#111', '#f07f12', '#c9a227'], '2k2': ['#d22', '#d22', '#d22', '#c9a227'],
  '100k': ['#7a4b21', '#111', '#f2d21b', '#c9a227'], '330': ['#f07f12', '#f07f12', '#7a4b21', '#c9a227'] };
function axial(a, b, largo, radio, cuerpo, bandas, bandaK) {
  // a, b = [x, z]; cuerpo acostado entre los dos pines
  const yb = T + radio + 0.3;
  const dir = new THREE.Vector3(b[0] - a[0], 0, b[1] - a[1]); const L = dir.length(); dir.normalize();
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const e0 = [mid[0] - dir.x * largo / 2, mid[1] - dir.z * largo / 2], e1 = [mid[0] + dir.x * largo / 2, mid[1] + dir.z * largo / 2];
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(radio, Math.max(largo - 2 * radio, 0.1), 6, 16), cuerpo);
  m.position.set(mid[0], yb, mid[1]); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); add(m);
  for (const [p, e] of [[a, e0], [b, e1]]) {
    tramo([p[0], T - 1.2, p[1]], [p[0], yb, p[1]], 0.28, METAL);
    tramo([p[0], yb, p[1]], [e[0], yb, e[1]], 0.28, METAL);
  }
  (bandas || []).forEach((col, i) => {
    const f = -0.28 + i * 0.17 + (i === 3 ? 0.08 : 0);
    const bd = new THREE.Mesh(new THREE.CylinderGeometry(radio * 1.06, radio * 1.06, largo * 0.09, 16), M(col));
    bd.position.set(mid[0] + dir.x * largo * f, yb, mid[1] + dir.z * largo * f);
    bd.quaternion.copy(m.quaternion); add(bd);
  });
  if (bandaK) {
    const s = bandaK.lado; // +1: banda hacia b
    const bd = new THREE.Mesh(new THREE.CylinderGeometry(radio * 1.05, radio * 1.05, largo * 0.14, 16), M(bandaK.color));
    bd.position.set(mid[0] + dir.x * largo * 0.36 * s, yb, mid[1] + dir.z * largo * 0.36 * s);
    bd.quaternion.copy(m.quaternion); add(bd);
  }
}
function parado(a, b, cuerpoFn) {
  for (const p of [a, b]) tramo([p[0], T - 1.2, p[1]], [p[0], T + 2.5, p[1]], 0.28, METAL);
  cuerpoFn((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.atan2(b[1] - a[1], b[0] - a[0]));
}
function dosPines(ref) {
  const c = comp[ref]; const [p1, p2] = c.pines;
  const a = [hx(c.placa, p1[0]), hz(p1[1])], b = [hx(c.placa, p2[0]), hz(p2[1])];
  const n = parseInt(ref.slice(1));
  if (ref[0] === 'R') {
    const v = /2k2/.test(c.desc) ? '2k2' : /100k/.test(c.desc) ? '100k' : /330/.test(c.desc) ? '330' : '10k';
    axial(a, b, 6.3, 1.2, M(0xd9c49a, { roughness: 0.7 }), BANDAS[v]);
  } else if (ref[0] === 'D') {
    const kEnB = p2[2] === 'K' ? 1 : -1;
    if (/1N4148/.test(c.desc)) axial(a, b, 3.9, 0.9, M(0xd2442a, { transparent: true, opacity: 0.75, roughness: 0.1 }), null, { lado: kEnB, color: '#111' });
    else if (/5819/.test(c.desc)) axial(a, b, 5.2, 1.35, NEGRO, null, { lado: kEnB, color: '#bbb' });
    else axial(a, b, 7.0, 1.75, NEGRO, null, { lado: kEnB, color: '#bbb' });
  } else if (ref[0] === 'C' && n <= 4) {
    parado(a, b, (x, z) => {
      const y0 = T + 1.2, y1 = y0 + 11;
      cil(2.5, y0, y1, x, z, M(n % 2 ? 0x1d3f8f : 0x222222, { roughness: 0.35 }), 32);
      cil(2.3, y1, y1 + 0.15, x, z, METAL, 32);
      const st = caja(x - 0.6, x + 0.6, y0 + 0.5, y1 - 0.5, z + 2.2, z + 2.55, M(0xdddddd)); st.position.x = x + 1.0;
    });
  } else if (ref[0] === 'C') {
    parado(a, b, (x, z, ang) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), M(0xe0a526, { roughness: 0.6 }));
      m.scale.set(2.2, 2.0, 1.2); m.position.set(x, T + 4.2, z); m.rotation.y = -ang; add(m);
    });
  } else if (ref[0] === 'F') {
    parado(a, b, (x, z, ang) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(3.7, 3.7, 3, 28), M(0xf3c613, { roughness: 0.5 }));
      m.rotation.set(Math.PI / 2, 0, 0); m.rotation.z = 0; m.position.set(x, T + 6.5, z);
      m.rotation.y = -ang; add(m);
    });
  }
}

// ---------------------------------------------------------------- modulos reales
function devkit() {
  const ref = 'U1'; zocalos(ref); destino = grupos.modulos;
  const xa = hx('P', 4), xb = hx('P', 14), xc = (xa + xb) / 2;
  const zT = hz(3) - 6.0, W = 28.3, L = 51.5;
  const x0 = xc - W / 2;
  const c = comp[ref];
  pcb(x0, x0 + W, zT, zT + L, YM, 1.6, '#16181d', (ctx) => {
    for (const p of c.pines) {
      const x = hx('P', p[0]) - x0, z = hz(p[1]) - zT; pad(ctx, x, z, 0.95);
      const izq = p[0] === 4;
      texto(ctx, p[2], izq ? x + 1.6 : x - 1.6, z, 1.25, '#fff', izq ? 'left' : 'right');
    }
    texto(ctx, 'ESP32 DEVKIT V1', W / 2, 21.5, 2.0);
    texto(ctx, 'EN', 5.0, 9.2, 1.4); texto(ctx, 'BOOT', 23.3, 9.2, 1.4);
  });
  const y = YM + 1.6;
  // micro USB
  caja(xc - 3.75, xc + 3.75, y, y + 2.6, zT - 1.0, zT + 4.8, METAL);
  caja(xc - 3.0, xc + 3.0, y + 0.5, y + 2.0, zT - 1.05, zT - 0.9, NEGRO);
  // botones EN / BOOT
  for (const bx of [x0 + 5.0, x0 + 23.3]) { caja(bx - 2, bx + 2, y, y + 1.6, zT + 3.6, zT + 7.4, METAL); caja(bx - .9, bx + .9, y + 1.6, y + 2.3, zT + 4.6, zT + 6.4, NEGRO); }
  caja(x0 + 6, x0 + 12.5, y, y + 1.6, zT + 10, zT + 13.5, NEGRO);           // AMS1117
  caja(x0 + 8.2, x0 + 10.3, y, y + 1.5, zT + 13.5, zT + 14.6, METAL);
  caja(x0 + 15.5, x0 + 20.5, y, y + 0.9, zT + 11, zT + 16, NEGRO);         // CP2102
  caja(x0 + 22, x0 + 23.6, y, y + 0.6, zT + 14, zT + 14.8, M(0xff2222, { emissive: 0xff0000, emissiveIntensity: 1.5 }));
  caja(x0 + 22, x0 + 23.6, y, y + 0.6, zT + 16, zT + 16.8, M(0x3355ff));
  // ESP-WROOM-32
  const mx0 = xc - 9, mz0 = zT + L - 25.5;
  pcb(mx0, mx0 + 18, mz0, zT + L, y, 0.8, '#1b2028', (ctx) => {
    ctx.strokeStyle = '#c9a443'; ctx.lineWidth = 0.45; ctx.beginPath();
    let xx = 2, z0 = 19.4, z1 = 24.2; ctx.moveTo(xx, z1);
    for (let i = 0; i < 6; i++) { ctx.lineTo(xx, z0); xx += 1.2; ctx.lineTo(xx, z0); ctx.lineTo(xx, z1 - 1.5); xx += 1.2; ctx.lineTo(xx, z1 - 1.5); }
    ctx.stroke();
  });
  const tShield = tex(16, 17.6, ctx => {
    const g = ctx.createLinearGradient(0, 0, 16, 17.6); g.addColorStop(0, '#d9dcdf'); g.addColorStop(1, '#b5b9be');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 16, 17.6);
    texto(ctx, 'ESP-WROOM-32', 8, 4.5, 1.6, '#333', 'center', 0, '700');
    texto(ctx, 'ESPRESSIF', 8, 7.5, 1.3, '#444');
    texto(ctx, 'Wi-Fi + BT', 8, 10.2, 1.1, '#555');
  }, 20);
  const sm = new THREE.MeshStandardMaterial({ map: tShield, metalness: 0.8, roughness: 0.35 });
  caja(mx0 + 1, mx0 + 17, y + 0.8, y + 3.2, mz0 + 0.6, mz0 + 18.2, [METAL, METAL, sm, METAL, METAL, METAL]);
  etiqueta('ESP32 DevKit V1 (30 pines)', xc, YM + 14, zT + 26);
  destino = grupos.base;
}

function pn532() {
  const ref = 'U10'; zocalos(ref); destino = grupos.modulos;
  const W = 42.7, D = 40.4;
  const x0 = hx('F', 9) - W / 2, z0 = hz(3) - 2.6;
  const c = comp[ref];
  pcb(x0, x0 + W, z0, z0 + D, YM, 1.6, '#c3162a', (ctx) => {
    // antena impresa: 4 espiras
    ctx.strokeStyle = '#ef6f55'; ctx.lineWidth = 0.75;
    for (let i = 0; i < 4; i++) { const m = 2.2 + i * 1.5; ctx.beginPath(); ctx.roundRect(m, 13.5 + i * 1.5, W - 2 * m, D - 13.5 - 2.2 - i * 3, 3); ctx.stroke(); }
    for (const p of c.pines) { const x = hx('F', p[0]) - x0, z = hz(p[1]) - z0; pad(ctx, x, z, 0.95); texto(ctx, p[2], x, z + 2.4, 1.05, '#fff', 'center', 0); }
    for (let i = 0; i < 4; i++) pad(ctx, 1.6, 8 + i * 2.54, 0.9);
    texto(ctx, 'PN532 NFC RFID Module V3', W / 2, 26.5, 2.3);
    texto(ctx, 'SPI  |  I2C  |  HSU', W / 2, 30.5, 1.7);
    for (const [hx_, hz_] of [[2.6, 2.6], [W - 2.6, 2.6], [2.6, D - 2.6], [W - 2.6, D - 2.6]]) { ctx.fillStyle = '#ddd'; ctx.beginPath(); ctx.arc(hx_, hz_, 1.7, 0, 7); ctx.fill(); ctx.fillStyle = '#333'; ctx.beginPath(); ctx.arc(hx_, hz_, 1.2, 0, 7); ctx.fill(); }
  });
  const y = YM + 1.6;
  const chip = tex(6, 6, ctx => { ctx.fillStyle = '#1a1a1a'; ctx.fillRect(0, 0, 6, 6); texto(ctx, 'PN532', 3, 2.6, 1.1, '#bbb'); texto(ctx, 'C106', 3, 4.0, 0.9, '#999'); ctx.fillStyle = '#777'; ctx.beginPath(); ctx.arc(0.8, 0.8, 0.3, 0, 7); ctx.fill(); }, 30);
  caja(x0 + 18, x0 + 24, y, y + 0.9, z0 + 6.5, z0 + 12.5, [NEGRO, NEGRO, new THREE.MeshStandardMaterial({ map: chip }), NEGRO, NEGRO, NEGRO]);
  caja(x0 + 26, x0 + 31, y, y + 1.1, z0 + 7.5, z0 + 10.7, METAL);                              // cristal 27,12 MHz
  // DIP switch 2 posiciones
  caja(x0 + 33.5, x0 + 39.5, y, y + 2.8, z0 + 5, z0 + 11, M(0x1f5fd0));
  for (const [i, on] of [[0, false], [1, true]]) caja(x0 + 34.6 + i * 2.6, x0 + 35.9 + i * 2.6, y + 2.8, y + 3.4, z0 + (on ? 5.8 : 8.2), z0 + (on ? 7.6 : 10.0), M(0xffffff));
  for (let i = 0; i < 10; i++) caja(x0 + 8 + (i % 5) * 2.2, x0 + 9.2 + (i % 5) * 2.2, y, y + 0.6, z0 + 6 + Math.floor(i / 5) * 3, z0 + 6.7 + Math.floor(i / 5) * 3, M(0xc8a46a));
  caja(x0 + 12, x0 + 15, y, y + 1.4, z0 + 10.5, z0 + 13, NEGRO);
  // separadores M3 en el borde lejano
  destino = grupos.base;
  for (const sx of [x0 + 2.6, x0 + W - 2.6]) cil(2.6, T, YM, sx, z0 + D - 2.6, M(0xf2f2f2, { roughness: 0.4 }), 6);
  destino = grupos.modulos;
  for (const sx of [x0 + 2.6, x0 + W - 2.6]) { cil(2.7, YM + 1.6, YM + 3.4, sx, z0 + D - 2.6, METAL, 20); }
  etiqueta('PN532 V3 (NFC)', x0 + W / 2, YM + 12, z0 + 24);
  destino = grupos.base;
}

function oled() {
  const ref = 'DS1'; zocalos(ref); destino = grupos.modulos;
  const W = 27.3, D = 27.8;
  const xc = (hx('F', 4) + hx('F', 7)) / 2, x0 = xc - W / 2, z0 = hz(20) - 1.9;
  const c = comp[ref];
  pcb(x0, x0 + W, z0, z0 + D, YM, 1.2, '#1f4fbf', (ctx) => {
    for (const p of c.pines) { const x = hx('F', p[0]) - x0, z = hz(p[1]) - z0; pad(ctx, x, z, 0.9); texto(ctx, p[2], x, z + 2.0, 1.0, '#fff'); }
    for (const [a, b] of [[1.7, 1.7], [W - 1.7, 1.7], [1.7, D - 1.7], [W - 1.7, D - 1.7]]) { ctx.fillStyle = '#ddd'; ctx.beginPath(); ctx.arc(a, b, 1.1, 0, 7); ctx.fill(); }
  });
  const y = YM + 1.2;
  const gz0 = z0 + 5.2;
  caja(x0 + 0.3, x0 + 27.0, y, y + 1.5, gz0, gz0 + 19.3, M(0x0b0b0e, { roughness: 0.08, metalness: 0.3 }));
  const pantalla = tex(21.7, 10.9, ctx => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 21.7, 10.9);
    texto(ctx, 'EPSILON 1', 10.85, 1.6, 2.2, '#e9f6ff', 'center', 0, '700');
    ctx.fillStyle = '#e9f6ff'; ctx.fillRect(0.5, 3.0, 20.7, 0.18);
    texto(ctx, 'IP 192.168.1.50', 0.6, 4.6, 1.45, '#e9f6ff', 'left', 0, '400');
    texto(ctx, 'MQTT OK  IN:000', 0.6, 6.6, 1.45, '#e9f6ff', 'left', 0, '400');
    texto(ctx, 'Acerque tarjeta', 0.6, 8.8, 1.6, '#e9f6ff', 'left', 0, '600');
  }, 40);
  const act = new THREE.Mesh(new THREE.PlaneGeometry(21.7, 10.9), new THREE.MeshBasicMaterial({ map: pantalla }));
  act.rotation.x = -Math.PI / 2; act.position.set(x0 + 13.65, y + 1.52, gz0 + 2.3 + 5.45); destino.add(act);
  caja(xc - 6, xc + 6, y - 0.2, y + 0.2, z0 + D - 3.2, z0 + D - 0.4, M(0xc8963e));            // flex
  etiqueta('OLED 0,96" I2C', xc, YM + 10, z0 + 16);
  destino = grupos.base;
}

function w5500() {
  const ref = 'U2'; zocalos(ref); destino = grupos.modulos;
  const L = 55, W = 28;
  const x1 = hx('P', 16) + 3.2, x0 = x1 - L, zc = hz(31), z0 = zc - W / 2;
  const c = comp[ref];
  pcb(x0, x1, z0, z0 + W, YM, 1.6, '#1e56a0', (ctx) => {
    for (const p of c.pines) { const x = hx('P', p[0]) - x0, z = hz(p[1]) - z0; pad(ctx, x, z, 0.95); texto(ctx, p[2], p[0] === 15 ? x - 1.6 : x + 1.6, z, 0.95, '#fff', p[0] === 15 ? 'right' : 'left'); }
    texto(ctx, 'W5500 Ethernet', 33, 4.0, 2.0);
    ctx.strokeStyle = '#4f86cc'; ctx.lineWidth = 0.25;
    for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.moveTo(22, 9 + i * 1.6); ctx.lineTo(29, 11 + i * 1.0); ctx.stroke(); }
  });
  const y = YM + 1.6;
  const chip = tex(7, 7, ctx => { ctx.fillStyle = '#1a1a1a'; ctx.fillRect(0, 0, 7, 7); texto(ctx, 'WIZnet', 3.5, 2.6, 1.1, '#bbb'); texto(ctx, 'W5500', 3.5, 4.2, 1.3, '#ccc', 'center', 0, '700'); }, 30);
  caja(x0 + 29, x0 + 36, y, y + 1.4, z0 + 9, z0 + 16, [NEGRO, NEGRO, new THREE.MeshStandardMaterial({ map: chip }), NEGRO, NEGRO, NEGRO]);
  caja(x0 + 28.2, x0 + 36.8, y, y + 0.3, z0 + 8.2, z0 + 16.8, METAL);
  caja(x0 + 38, x0 + 48.5, y, y + 3.5, z0 + 19, z0 + 23.7, METAL);                           // cristal 25 MHz
  caja(x0 + 26, x0 + 32.5, y, y + 1.6, z0 + 19.5, z0 + 23, NEGRO);                           // LDO
  // RJ45 HR911105A (sobresale por el borde izquierdo)
  const rx0 = x0 - 3, rx1 = x0 + 18.5, rz0 = zc - 8, rz1 = zc + 8, ry1 = y + 13.5;
  caja(rx0, rx1, y, ry1, rz0, rz1, M(0xb9bec4, { metalness: 0.85, roughness: 0.35 }));
  caja(rx0 - 0.05, rx0 + 9, y + 2.2, y + 11.2, zc - 6, zc + 6, M(0x0c0c0c));
  caja(rx0 - 0.1, rx0 + 0.2, y + 11.6, y + 12.9, rz0 + 1, rz0 + 3.5, M(0x22ff44, { emissive: 0x11aa22, emissiveIntensity: 1.2 }));
  caja(rx0 - 0.1, rx0 + 0.2, y + 11.6, y + 12.9, rz1 - 3.5, rz1 - 1, M(0xffbb00, { emissive: 0xaa7700, emissiveIntensity: 1.2 }));
  etiqueta('W5500 Ethernet (RJ45 al costado)', x0 + 30, YM + 22, zc);
  destino = grupos.base;
}

function rele() {
  const ref = 'K1'; zocalos(ref); destino = grupos.modulos;
  const L = 50, W = 26;
  const x1 = hx('P', 16) + 3.0, x0 = x1 - L, zc = hz(43), z0 = zc - W / 2;
  const c = comp[ref];
  pcb(x0, x1, z0, z0 + W, YM, 1.6, '#1e56a0', (ctx) => {
    for (const p of c.pines) { const x = hx('P', p[0]) - x0, z = hz(p[1]) - z0; pad(ctx, x, z, 0.95); texto(ctx, p[2], x - 1.7, z, 1.1, '#fff', 'right'); }
    texto(ctx, 'NO', 10.5, 6.5, 1.3); texto(ctx, 'COM', 10.5, 13, 1.3); texto(ctx, 'NC', 10.5, 19.5, 1.3);
    texto(ctx, 'H  L', 44.8, 2.0, 1.2);
    texto(ctx, '1 Relay Module', 30, 23.5, 1.6);
  });
  const y = YM + 1.6;
  const tRel = tex(19, 15.5, ctx => {
    ctx.fillStyle = '#1f5fd0'; ctx.fillRect(0, 0, 19, 15.5);
    texto(ctx, 'SONGLE', 9.5, 3.0, 1.9, '#fff', 'center', 0, '700');
    texto(ctx, 'SRD-05VDC-SL-C', 9.5, 6.3, 1.45, '#fff');
    texto(ctx, '10A 250VAC  10A 30VDC', 9.5, 9.0, 1.05, '#fff', 'center', 0, '400');
  }, 24);
  const azul = M(0x1f5fd0, { roughness: 0.35 });
  caja(x0 + 15, x0 + 34, y, y + 15.3, zc - 7.75, zc + 7.75, [azul, azul, new THREE.MeshStandardMaterial({ map: tRel, roughness: 0.35 }), azul, azul, azul]);
  // bornera 3P 5,08 (sale por el borde izquierdo)
  caja(x0 - 2, x0 + 7.6, y, y + 10, zc - 7.6, zc + 7.6, M(0x1f63c6, { roughness: 0.4 }));
  for (const dz of [-5.08, 0, 5.08]) {
    cil(1.6, y + 10, y + 10.4, x0 + 3.4, zc + dz, METAL, 20);
    caja(x0 + 2.7, x0 + 4.1, y + 10.4, y + 10.6, zc + dz - 0.25, zc + dz + 0.25, NEGRO);
    caja(x0 - 2.05, x0 - 1.9, y + 2.5, y + 6.5, zc + dz - 1.8, zc + dz + 1.8, M(0x0a0a0a));
  }
  caja(x0 + 42.5, x0 + 50 - 3.5, y, y + 2.5, z0 + 1.2, z0 + 3.6, PLASTICO);                 // jumper H/L
  caja(x0 + 42.4, x0 + 45.0, y + 2.5, y + 6.5, z0 + 1.0, z0 + 3.8, M(0xf2c40f));
  caja(x0 + 38, x0 + 42, y, y + 4.5, zc + 2, zc + 4.5, NEGRO);                               // transistor
  caja(x0 + 40, x0 + 41.6, y, y + 0.8, zc - 6, zc - 5.2, M(0xff2222, { emissive: 0xaa0000 }));
  caja(x0 + 40, x0 + 41.6, y, y + 0.8, zc - 3, zc - 2.2, M(0x22dd44, { emissive: 0x119922 }));
  etiqueta('Relé 1 canal (jumper en H)', x0 + 26, YM + 24, zc);
  destino = grupos.base;
}

function max98357() {
  const ref = 'U5'; zocalos(ref); destino = grupos.modulos;
  const W = 17.8, D = 19.3, xc = hx('F', 4), x0 = xc - W / 2, z0 = hz(39) - 1.6;
  const c = comp[ref];
  pcb(x0, x0 + W, z0, z0 + D, YM, 1.6, '#24307a', (ctx) => {
    for (const p of c.pines) { const x = hx('F', p[0]) - x0, z = hz(p[1]) - z0; pad(ctx, x, z, 0.9); texto(ctx, p[2], x, z + 2.4, 0.8, '#fff', 'center', -Math.PI / 2 * 0); }
    texto(ctx, 'MAX98357', W / 2, 8.5, 1.5); texto(ctx, 'I2S 3W Class D', W / 2, 10.5, 1.0); texto(ctx, '+      -', W / 2, 13.0, 1.4);
  });
  const y = YM + 1.6;
  caja(xc - 1.5, xc + 1.5, y, y + 0.8, z0 + 4.5, z0 + 7.5, NEGRO);
  caja(xc - 4, xc + 4, y, y + 8, z0 + D - 6.5, z0 + D, M(0x2f9e44, { roughness: 0.45 }));     // bornera 3,5 mm
  for (const dx of [-1.75, 1.75]) cil(1.1, y + 8, y + 8.3, xc + dx, z0 + D - 3.5, METAL, 16);
  etiqueta('MAX98357A (amplificador)', xc + 6, YM + 14, z0 + 10);
  destino = grupos.base;
  return [xc, y + 4, z0 + D];
}

function inmp441() {
  const ref = 'MK1'; zocalos(ref); destino = grupos.modulos;
  const xc = hx('F', 3), zc = (hz(33) + hz(37)) / 2;
  const t = tex(14.2, 14.2, ctx => {
    ctx.fillStyle = '#2a2f8f'; ctx.fillRect(0, 0, 14.2, 14.2);
    texto(ctx, 'INMP441', 7.1, 7.1, 1.6);
    const c = comp[ref];
    for (const p of c.pines) { const x = hx('F', p[0]) - xc + 7.1, z = hz(p[1]) - zc + 7.1; pad(ctx, x, z, 0.8); texto(ctx, p[2], x, z + (p[1] === 33 ? 1.8 : -1.8), 0.85); }
  }, 30);
  const lado = M(0x2a2f8f);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(7.1, 7.1, 1.2, 40), [lado, new THREE.MeshStandardMaterial({ map: t }), lado]);
  m.position.set(xc, YM + 0.6, zc); add(m);
  caja(xc - 2.4, xc + 2.4, YM - 1.0, YM, zc - 1.9, zc + 1.9, METAL);                          // MEMS abajo
  etiqueta('INMP441 (micrófono)', xc + 10, YM + 9, zc);
  destino = grupos.base;
}

function parlante(bornera) {
  destino = grupos.base;
  const xc = boardX.F + DATA.placas.F.cols * P + 24, zc = hz(40), y0 = 0;
  cil(14, y0, y0 + 2.2, xc, zc, M(0x222222, { metalness: 0.4, roughness: 0.4 }), 48);
  const cono = new THREE.Mesh(new THREE.CylinderGeometry(12, 4, 3.2, 48, 1, true), M(0x3a3a3a, { roughness: 0.8, side: THREE.DoubleSide }));
  cono.position.set(xc, y0 + 2.2 + 1.6 - 3.2, zc); cono.rotation.x = Math.PI; add(cono);
  cil(4.2, y0 + 1.0, y0 + 2.6, xc, zc, M(0x2b2b2b, { roughness: 0.3 }), 32);
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; caja(xc + Math.cos(a) * 13 - .4, xc + Math.cos(a) * 13 + .4, y0 + 2.2, y0 + 2.4, zc + Math.sin(a) * 13 - .4, zc + Math.sin(a) * 13 + .4, METAL); }
  // cables rojo y negro a la bornera del MAX98357A
  const [bx, by, bz] = bornera;
  for (const [dx, col] of [[-1.75, 0xd62828], [1.75, 0x151515]]) {
    const curva = new THREE.CatmullRomCurve3([
      new THREE.Vector3(bx + dx, by, bz + 0.5), new THREE.Vector3(bx + dx, by - 2, bz + 8),
      new THREE.Vector3((bx + xc) / 2, 6, bz + 14), new THREE.Vector3(xc - 9 + dx, 3, zc + 13), new THREE.Vector3(xc - 6 + dx, 2.4, zc + 9)]);
    add(new THREE.Mesh(new THREE.TubeGeometry(curva, 60, 0.55, 8), M(col, { roughness: 0.5 })));
  }
  etiqueta('Parlante 8 Ω 1 W, 28 mm', xc, 14, zc);
}

function led5mm() {
  const c = comp.D10;
  const xs = c.pines.map(p => hx('F', p[0])), z = hz(c.pines[0][1]);
  const xc = (Math.min(...xs) + Math.max(...xs)) / 2;
  for (const x of xs) tramo([x, T - 1.2, z], [x, T + 3, z], 0.25, METAL);
  for (const x of xs) tramo([x, T + 3, z], [xc + (x - xc) * 0.25, T + 3.6, z], 0.25, METAL);
  const lechoso = M(0xd9e6ff, { transparent: true, opacity: 0.75, roughness: 0.15, emissive: 0x3f6bff, emissiveIntensity: 0.9 });
  cil(2.9, T + 3.6, T + 4.6, xc, z, lechoso, 32);
  cil(2.5, T + 4.6, T + 9.2, xc, z, lechoso, 32);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(2.5, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), lechoso);
  dome.position.set(xc, T + 9.2, z); add(dome);
  const luz = new THREE.PointLight(0x4f7bff, 8, 30); luz.position.set(xc, T + 10, z); scene.add(luz);
}

function tact(ref, grande) {
  const c = comp[ref];
  const xs = c.pines.map(p => hx(c.placa, p[0])), zs = c.pines.map(p => hz(p[1]));
  const xc = (Math.min(...xs) + Math.max(...xs)) / 2, zc = (Math.min(...zs) + Math.max(...zs)) / 2;
  const s = grande ? 6 : 3, h = grande ? 4.3 : 3.5;
  caja(xc - s, xc + s, T, T + h, zc - s, zc + s, NEGRO);
  caja(xc - s, xc + s, T + h, T + h + 0.3, zc - s, zc + s, METAL);
  if (grande) { cil(5.75, T + h + 0.3, T + h + 3.5, xc, zc, M(0x1f6fd6, { roughness: 0.35 }), 40); }
  else cil(1.75, T + h + 0.3, T + h + 1.6, xc, zc, NEGRO, 24);
}

function recom(ref) {
  const c = comp[ref];
  const xs = c.pines.map(p => hx('P', p[0])), z = hz(c.pines[0][1]);
  const xc = (Math.min(...xs) + Math.max(...xs)) / 2;
  for (const x of xs) tramo([x, T - 1.2, z], [x, T + 0.6, z], 0.3, METAL);
  const t = tex(11.6, 10.4, ctx => {
    ctx.fillStyle = '#141414'; ctx.fillRect(0, 0, 11.6, 10.4);
    texto(ctx, 'RECOM', 5.8, 2.3, 1.7, '#fff', 'center', 0, '700');
    texto(ctx, ref === 'PS1' ? 'R-78E5.0-1.0' : 'R-78E3.3-1.0', 5.8, 5.0, 1.25, '#fff');
    texto(ctx, 'DC/DC', 5.8, 7.4, 1.1, '#ccc');
  }, 30);
  const n = M(0x141414);
  caja(xc - 5.8, xc + 5.8, T + 0.6, T + 11, z - 3.0, z + 4.5, [n, n, n, n, new THREE.MeshStandardMaterial({ map: t }), n]);
}

function dip4(ref) {
  const c = comp[ref];
  const xs = c.pines.map(p => hx('P', p[0])), zs = c.pines.map(p => hz(p[1]));
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  for (const p of c.pines) { const x = hx('P', p[0]), z = hz(p[1]); tramo([x, T - 1.2, z], [x, T + 1.6, z], 0.3, METAL); tramo([x, T + 1.6, z], [x + (x < (x0 + x1) / 2 ? 0.9 : -0.9), T + 2.2, z], 0.3, METAL); }
  const t = tex(6.0, 4.6, ctx => { ctx.fillStyle = '#ecebe6'; ctx.fillRect(0, 0, 6, 4.6); texto(ctx, 'PC817', 3, 2.4, 1.2, '#333'); ctx.fillStyle = '#999'; ctx.beginPath(); ctx.arc(0.8, 0.8, 0.35, 0, 7); ctx.fill(); }, 30);
  const b = M(0xecebe6);
  caja(x0 + 0.8, x1 - 0.8, T + 0.6, T + 4.0, (z0 + z1) / 2 - 2.6, (z0 + z1) / 2 + 2.6, [b, b, new THREE.MeshStandardMaterial({ map: t }), b, b, b]);
}

function bornera(ref, color) {
  const c = comp[ref];
  const xs = c.pines.map(p => hx('P', p[0])), z = hz(c.pines[0][1]);
  const x0 = Math.min(...xs) - 2.54, x1 = Math.max(...xs) + 2.54;
  caja(x0, x1, T, T + 10, z - 3.6, z + 4.0, M(color, { roughness: 0.45 }));
  for (const x of xs) {
    cil(1.6, T + 10, T + 10.4, x, z - 0.5, METAL, 20);
    caja(x - 0.7, x + 0.7, T + 10.4, T + 10.6, z - 0.75, z - 0.25, NEGRO);
    caja(x - 1.7, x + 1.7, T + 2.5, T + 6.5, z + 3.95, z + 4.1, M(0x0a0a0a));
  }
}

function jackDC() {
  const [xa, z] = pin('J1', '+'), [xb] = pin('J1', '-');
  const xc = (xa + xb) / 2;
  caja(xc - 4.5, xc + 4.5, T, T + 11, z - 9.5, z + 4.8, NEGRO);
  const boca = cil(3.1, T + 2.4, T + 8.6, xc, z + 4.85, M(0x050505), 32);
  boca.rotation.x = Math.PI / 2; boca.position.set(xc, T + 5.5, z + 4.6); boca.scale.y = 0.06;
  tramo([xc, T + 5.5, z + 4.9], [xc, T + 5.5, z - 3], 0.5, METAL);
}

function cinta() {
  // headers macho 2x10 + conectores IDC + cable plano gris con hilo rojo en el pin 1
  const ext = {};
  for (const ref of ['J4', 'J5']) {
    const c = comp[ref];
    const xs = c.pines.map(p => hx(c.placa, p[0])), zs = c.pines.map(p => hz(p[1]));
    const x0 = Math.min(...xs) - 1.27, x1 = Math.max(...xs) + 1.27, z0 = Math.min(...zs) - 1.27, z1 = Math.max(...zs) + 1.27;
    caja(x0, x1, T, T + 2.5, z0, z1, PLASTICO);
    caja(x0 - 2.5, x1 + 2.5, T + 2.5, T + 11.5, z0 - 1.8, z1 + 1.8, M(0x1b1b1b, { roughness: 0.5 }));
    caja(x0 - 2.6, x0 - 1.2, T + 4, T + 8, z1 + 1.8, z1 + 2.6, M(0x1b1b1b));
    ext[ref] = { x0, x1, zc: (z0 + z1) / 2, y: T + 11.5 };
  }
  const a = ext.J4, b = ext.J5;
  const borde = (xa, xb) => new THREE.CubicBezierCurve3(
    new THREE.Vector3(xa, a.y, a.zc), new THREE.Vector3(xa, a.y + 30, a.zc),
    new THREE.Vector3(xb, b.y + 30, b.zc), new THREE.Vector3(xb, b.y, b.zc));
  const ca = borde(a.x0, b.x0), cb = borde(a.x1, b.x1);
  const N = 80;
  const franja = (t0, t1, color) => {
    const pos = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const pa = ca.getPoint(i / N), pb = cb.getPoint(i / N);
      const p0 = pa.clone().lerp(pb, t0), p1 = pa.clone().lerp(pb, t1);
      pos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
      if (i < N) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    add(new THREE.Mesh(g, M(color, { side: THREE.DoubleSide, roughness: 0.7 })));
  };
  franja(0, 0.05, 0xc62828);
  franja(0.05, 1, 0x9aa0a6);
  etiqueta('Cable plano 2×10 (J4 ↔ J5)', (a.x1 + b.x0) / 2, a.y + 32, (a.zc + b.zc) / 2);
}

function soldaduras() {
  const pts = [];
  for (const c of DATA.comps) for (const p of c.pines) pts.push([hx(c.placa, p[0]), hz(p[1])]);
  const g = new THREE.ConeGeometry(0.95, 0.9, 12);
  const im = new THREE.InstancedMesh(g, M(0xd7dadd, { metalness: 0.9, roughness: 0.25 }), pts.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0));
  pts.forEach(([x, z], i) => { m.compose(new THREE.Vector3(x, -0.45, z), q, new THREE.Vector3(1, 1, 1)); im.setMatrixAt(i, m); });
  grupos.base.add(im);
}

// ---------------------------------------------------------------- construir
devkit(); pn532(); oled(); w5500(); rele(); inmp441();
const bornAmp = max98357();
parlante(bornAmp);
led5mm(); tact('SW1', true); tact('SW3', false);
recom('PS1'); recom('PS2');
['U6', 'U7', 'U8'].forEach(dip4);
bornera('J3', 0x1d8a46); bornera('J2', 0x1d8a46); jackDC();
cinta(); soldaduras();
for (const c of DATA.comps) if (c.pines.length === 2 && /^[RDCF]/.test(c.ref) && !['J1', 'J2'].includes(c.ref)) dosPines(c.ref);
etiqueta('Placa PRINCIPAL 43 × 150 mm', boardX.P + 21.6, 4, -10);
etiqueta('Placa FRONTAL 43 × 117 mm', boardX.F + 21.6, 4, -10);
etiqueta('R-78E 5 V / 3,3 V', boardX.P + 14, 18, hz(51));
etiqueta('Entradas IN1-IN3 + GND', boardX.P + 10, 16, hz(60));
etiqueta('12 V', boardX.P + 33, 16, hz(60.5));
grupos.etiquetas.visible = true;

// ---------------------------------------------------------------- camara y UI
const caja3 = new THREE.Box3().setFromObject(grupos.base);
const centro = caja3.getCenter(new THREE.Vector3());
controls.target.copy(centro);
const radio = caja3.getBoundingSphere(new THREE.Sphere()).radius;
const dirs = { iso: [-0.28, 0.72, 0.64], arriba: [0, 1, 0.0001], abajo: [0, -1, 0.0001], costado: [-0.97, 0.25, 0] };
function vista(n) {
  const vf = THREE.MathUtils.degToRad(camera.fov), hf = 2 * Math.atan(Math.tan(vf / 2) * camera.aspect);
  const dist = radio / Math.sin(Math.min(vf, hf) / 2) * (n === 'iso' ? 0.8 : 0.85);
  const d = new THREE.Vector3(...dirs[n]).normalize().multiplyScalar(dist);
  camera.up.set(0, 1, 0); if (n === 'arriba' || n === 'abajo') camera.up.set(0, 0, -1);
  camera.position.copy(centro).add(d); controls.target.copy(centro); controls.update();
}vista('iso');
document.querySelectorAll('[data-vista]').forEach(b => b.onclick = () => vista(b.dataset.vista));
document.getElementById('modulos').onchange = e => { grupos.modulos.visible = e.target.checked; };
document.getElementById('etiquetas').onchange = e => { grupos.etiquetas.visible = e.target.checked; };
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
window.__listo = true;
