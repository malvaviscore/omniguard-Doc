// Portada: fondo y letras en 2D, personajes del juego en WebGL. Unidades del mundo: 256 = 1 m; x derecha, y arriba, z hacia quien mira.
const S = 2400, $ = i => document.getElementById(i);
let semilla = 7; const az = () => (semilla = (semilla * 16807) % 2147483647) / 2147483647;

function fondo() {
  const c = $('fondo').getContext('2d');
  let g = c.createLinearGradient(0, 0, 0, S);
  g.addColorStop(0, '#050505'); g.addColorStop(.30, '#081030'); g.addColorStop(.62, '#1c3a9c'); g.addColorStop(.74, '#4f7bff'); g.addColorStop(1, '#0a1230');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  for (let i = 0; i < 150; i++) { c.fillStyle = `rgba(210,222,255,${.2 + az() * .6})`; const r = 1.5 + az() * 3; c.fillRect(az() * S, az() * 1250, r, r); }
  // rayos de la luna
  const lx = 1400, ly = 1090, R = 640;
  g = c.createRadialGradient(lx, ly, R * .8, lx, ly, R * 2.1); g.addColorStop(0, 'rgba(150,180,255,.65)'); g.addColorStop(1, 'rgba(61,107,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  g = c.createRadialGradient(lx - 160, ly - 200, 40, lx, ly, R); g.addColorStop(0, '#fffdf0'); g.addColorStop(.75, '#f4ecca'); g.addColorStop(1, '#d9d3c8');
  c.fillStyle = g; c.beginPath(); c.arc(lx, ly, R, 0, 7); c.fill();
  c.fillStyle = 'rgba(150,150,170,.22)';
  for (const [x, y, r] of [[-420, -250, 90], [-520, 40, 60], [430, -330, 70], [520, -60, 110], [-330, 330, 70], [380, 260, 60]]) { c.beginPath(); c.arc(lx + x, ly + y, r, 0, 7); c.fill(); }
  // parque industrial
  const fila = (base, color, alto, luz) => {
    let x = -40;
    while (x < S + 40) {
      const w = 130 + az() * 210, h = alto * (.45 + az() * .75);
      c.fillStyle = color; c.fillRect(x, base - h, w, h + 500);
      const t = az();
      if (t < .28) { c.fillRect(x + w * .25, base - h - 150, 44, 160); c.fillRect(x + w * .55, base - h - 110, 44, 120); }
      else if (t < .55) { c.beginPath(); for (let k = 0; k < 3; k++) { c.moveTo(x + w * k / 3, base - h + 2); c.lineTo(x + w * k / 3, base - h - 60); c.lineTo(x + w * (k + 1) / 3, base - h + 2); } c.fill(); }
      for (let yy = base - h + 40; yy < base - 40; yy += 62) for (let xx = x + 26; xx < x + w - 44; xx += 56) if (az() < luz) { c.fillStyle = az() < .75 ? 'rgba(255,205,110,.9)' : 'rgba(150,185,255,.9)'; c.fillRect(xx, yy, 26, 30); }
      x += w + az() * 36;
    }
  };
  fila(1500, '#16266a', 420, .12); fila(1570, '#0a1234', 280, .26);
  // patio, con luz bajo Beto
  g = c.createLinearGradient(0, 1540, 0, S); g.addColorStop(0, '#16204c'); g.addColorStop(.5, '#1a2350'); g.addColorStop(1, '#070a18');
  c.fillStyle = g; c.fillRect(0, 1550, S, 850);
  c.save(); c.translate(1010, 2080); c.scale(1, .2);
  g = c.createRadialGradient(0, 0, 60, 0, 0, 1150); g.addColorStop(0, 'rgba(255,214,120,.95)'); g.addColorStop(.62, 'rgba(255,190,90,.62)'); g.addColorStop(.72, 'rgba(255,190,90,.10)'); g.addColorStop(1, 'rgba(255,190,90,0)');
  c.fillStyle = g; c.beginPath(); c.arc(0, 0, 1150, 0, 7); c.fill(); c.restore();
}

function texto3d(c, s, x, y, tam, cara, borde, fondo3d, prof, traz) {
  c.font = `700 ${tam}px R`; c.textAlign = 'center'; c.lineJoin = 'round';
  c.strokeStyle = '#05060c'; c.lineWidth = traz * 2.1; for (let i = prof; i >= 0; i -= 4) c.strokeText(s, x, y + i);
  c.strokeStyle = fondo3d; c.lineWidth = traz; for (let i = prof; i >= 0; i -= 2) c.strokeText(s, x, y + i);
  c.strokeStyle = borde; c.lineWidth = traz; c.strokeText(s, x, y);
  c.fillStyle = cara; c.fillText(s, x, y);
}
function escudo(c, x, y, k) {
  c.save(); c.translate(x, y); c.scale(k, k); c.translate(-50, -55); c.lineJoin = 'round';
  const p = new Path2D('M50 6 L90 21 V54 C90 81 72 98 50 107 C28 98 10 81 10 54 V21 Z');
  c.fillStyle = '#050505'; c.fill(p); c.strokeStyle = '#3d6bff'; c.lineWidth = 8; c.stroke(p);
  c.lineWidth = 4; c.beginPath(); c.arc(50, 55, 20, 0, 7); c.stroke(); c.fillStyle = '#3d6bff'; c.beginPath(); c.arc(50, 55, 7.5, 0, 7); c.fill(); c.restore();
}
function titulo() {
  const c = $('titulo').getContext('2d');
  c.save(); c.translate(1200, -95); c.rotate(-.035); c.translate(-1200, 0);
  let g = c.createLinearGradient(0, 270, 0, 400); g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#b9cbff');
  c.letterSpacing = '26px'; texto3d(c, 'OPERACIÓN', 1210, 400, 205, g, '#16235e', '#101a4a', 18, 16);
  g = c.createLinearGradient(0, 440, 0, 775); g.addColorStop(0, '#fff1a8'); g.addColorStop(.45, '#ffc02e'); g.addColorStop(.55, '#ff9d1c'); g.addColorStop(1, '#f0561a');
  c.letterSpacing = '4px'; texto3d(c, 'MAPACHE', 1202, 770, 520, g, '#3a1408', '#7a2410', 38, 24);
  c.restore();
}

// ---------------------------------------------------------------- 3D
const VS = `#version 300 es
in vec3 p,n,k; in float s,l; uniform mat4 V,P; uniform mat3 R; uniform vec3 T; uniform float E,B; out vec3 vn,vk,vp; out float vl;
void main(){ vec4 q=V*vec4(R*p*E+T,1.); vec4 b=q; b.z+= B>.5 ? -6.*E : (l>.5 ? min(-s,60.)*E : 0.); gl_Position=P*q; vec4 c=P*b; gl_Position.z=c.z/c.w*gl_Position.w;
 vn=R*n; vk=k; vl=l; vp=q.xyz; }`;
const FS = `#version 300 es
precision highp float; in vec3 vn,vk,vp; in float vl; uniform float M; uniform vec3 L1,C1,C2,CA,CR; uniform mat4 V; out vec4 o;
void main(){ if(M<.5){o=vec4(.02,.02,.05,1.);return;} if(M>1.5){o=vec4(vk,1.);return;}
 vec3 n=normalize(vn), v=normalize(-(inverse(mat3(V))*vp)); float d=dot(n,normalize(L1));
 float a=smoothstep(-.15,.22,d)*.62+smoothstep(.35,.95,d)*.38; float r=pow(1.-max(dot(n,v),0.),2.6);
 vec3 b=pow(vk,vec3(1.18)); vec3 c=b*(CA+C1*a+C2*max(n.y*.5+.5,0.)); c+=CR*r*smoothstep(-.35,.6,n.y+.25*abs(n.x));
 float h=pow(max(dot(reflect(-normalize(L1),n),v),0.),26.); c+=C1*h*.22;
 if(vl>.5) c=mix(c,vk*min(vec3(1.),CA*.5+C1*.75+.3),.95); o=vec4(min(c,1.),1.); }`;

function lienzo(id) {
  const gl = $(id).getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
  const pr = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) document.title = 'ERROR ' + gl.getShaderInfoLog(h); gl.attachShader(pr, h); }
  ['p', 'n', 'k', 's', 'l'].forEach((a, i) => gl.bindAttribLocation(pr, i, a)); gl.linkProgram(pr); gl.useProgram(pr);
  gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.viewport(0, 0, S, S); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  const u = n => gl.getUniformLocation(pr, n), cache = {};
  const buf = d => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.STATIC_DRAW); return b; };
  const atr = (i, n, st, of) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, st * 4, of * 4); };
  const f = 1 / Math.tan(CAM.fov * Math.PI / 360), z0 = 100, z1 = 6000;
  gl.uniformMatrix4fv(u('P'), false, [f, 0, 0, 0, 0, f, 0, 0, 0, 0, (z0 + z1) / (z0 - z1), -1, 0, 0, 2 * z0 * z1 / (z0 - z1), 0]);
  const [ex, ey, ez] = CAM.ojo, t = CAM.incl, ct = Math.cos(t), st = Math.sin(t);
  gl.uniformMatrix4fv(u('V'), false, [1, 0, 0, 0, 0, ct, st, 0, 0, -st, ct, 0, -ex, -(ey * ct - ez * st), -(ey * st + ez * ct), 1]);
  return (m, o) => {
    const [x, y, z] = o.en, gy = o.giro || 0, gz = o.alabeo || 0, gx = o.cabeceo || 0, E = o.esc || 1;
    const c1 = Math.cos(gy), s1 = Math.sin(gy), c2 = Math.cos(gz), s2 = Math.sin(gz), c3 = Math.cos(gx), s3 = Math.sin(gx);
    const mul = (a, b) => a.map((_, i) => [0, 1, 2].map(j => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j]));
    const r = mul(mul([[c2, -s2, 0], [s2, c2, 0], [0, 0, 1]], [[1, 0, 0], [0, c3, -s3], [0, s3, c3]]), [[c1, 0, s1], [0, 1, 0], [-s1, 0, c1]]);
    gl.uniformMatrix3fv(u('R'), false, [0, 1, 2].flatMap(j => r.map(q => q[j]))); gl.uniform3f(u('T'), x, y, z); gl.uniform1f(u('E'), E);
    const luz = { L1: [.45, .55, .75], C1: [.78, .66, .46], C2: [.16, .2, .36], CA: [.30, .32, .46], CR: [.20, .36, .95], ...(o.luz || {}) };
    for (const k in luz) gl.uniform3f(u(k), ...luz[k]);
    const d = MODELOS[m]; cache[m] = cache[m] || (Array.isArray(d) ? { v: buf(d), n: d.length / 6 } : { t: buf(d.t), nt: d.t.length / 11, c: d.c.length && buf(d.c), nc: d.c.length / 4 }); const q = cache[m];
    for (let i = 0; i < 5; i++) gl.disableVertexAttribArray(i);
    if (q.v) { gl.bindBuffer(gl.ARRAY_BUFFER, q.v); atr(0, 3, 6, 0); atr(2, 3, 6, 3); gl.uniform1f(u('B'), 0); gl.disable(gl.CULL_FACE);
      gl.uniform1f(u('M'), o.borde ? 0 : 2); gl.drawArrays(gl.TRIANGLES, 0, q.n); gl.enable(gl.CULL_FACE); return; }
    if (q.c) { gl.bindBuffer(gl.ARRAY_BUFFER, q.c); atr(0, 3, 4, 0); gl.uniform1f(u('M'), 0); gl.uniform1f(u('B'), 1); gl.cullFace(gl.FRONT); gl.drawArrays(gl.TRIANGLES, 0, q.nc); gl.disableVertexAttribArray(0); }
    gl.bindBuffer(gl.ARRAY_BUFFER, q.t); atr(0, 3, 11, 0); atr(1, 3, 11, 3); atr(2, 3, 11, 6); atr(3, 1, 11, 9); atr(4, 1, 11, 10);
    gl.uniform1f(u('M'), 1); gl.uniform1f(u('B'), 0); gl.cullFace(gl.BACK); gl.drawArrays(gl.TRIANGLES, 0, q.nt);
  };
}
const CAM = { fov: 34, ojo: [0, 330, 2100], incl: -.067 };      // incl negativa: mira un poco hacia arriba

// punto del mundo a la imagen, para las sombras del piso
function aPantalla(x, y, z) {
  const f = S / 2 / Math.tan(CAM.fov * Math.PI / 360), t = CAM.incl, dx = x - CAM.ojo[0], dy = y - CAM.ojo[1], dz = z - CAM.ojo[2];
  const yy = dy * Math.cos(t) - dz * Math.sin(t), zz = dy * Math.sin(t) + dz * Math.cos(t);
  return [S / 2 + f * dx / -zz, S / 2 - f * yy / -zz, f / -zz];
}
function sombra(x, z, r, a = .5) {
  const c = $('fondo').getContext('2d'), [px, py, k] = aPantalla(x, 0, z);
  c.save(); c.translate(px, py); c.scale(1, .2); const g = c.createRadialGradient(0, 0, 0, 0, 0, r * k); g.addColorStop(0, `rgba(4,6,20,${a})`); g.addColorStop(.6, `rgba(4,6,20,${a * .8})`); g.addColorStop(1, 'rgba(4,6,20,0)');
  c.fillStyle = g; c.beginPath(); c.arc(0, 0, r * k, 0, 7); c.fill(); c.restore();
}

document.fonts.load('700 100px R').then(() => document.fonts.load('600 60px R')).then(() => {
  fondo(); titulo(); detalles();
  const a = lienzo('a'), b = lienzo('b');
  const noche = { C1: [.42, .46, .62], C2: [.10, .13, .26], CA: [.24, .26, .42], CR: [.55, .68, 1.0] };
  // Don Tejón, enorme, contra la luna
  sombra(130, -330, 360, .6);
  a('tejon', { en: [130, -10, -430], esc: 1.42, giro: -.12, luz: { L1: [-.1, .2, .9], C1: [.52, .44, .42], C2: [.10, .12, .24], CA: [.30, .29, .44], CR: [.62, .74, 1.0] } });
  // lo de los lados
  sombra(-600, -260, 260); a('pila', { en: [-600, 0, -300], esc: 1.25, giro: .5, luz: noche });
  sombra(640, -400, 420); a('patrulla', { en: [650, 0, -420], esc: 1.1, giro: -.62, luz: { C1: [.66, .64, .66], C2: [.12, .14, .22], CA: [.30, .31, .40] } });
  // Beto con su mapache
  sombra(-150, 130, 190, .65);
  a('beto', { en: [-150, 18, 130], esc: 1.18, giro: .16, alabeo: .03 });
  a('cargado', { en: [-150, 128, 245], esc: .95, giro: .45, alabeo: -.16 });
  // la banda
  sombra(-428, 330, 110, .6); a('corre', { en: [-428, 22, 330], esc: 1.15, giro: .42, alabeo: .06 }); a('galleta', { en: [-430, 262, 372], esc: 1.3, giro: .3, cabeceo: .7 });
  sombra(250, 380, 110, .6); a('burla', { en: [255, 34, 380], esc: 1.15, giro: -.3, alabeo: -.05 });
  a('cono', { en: [462, 0, 330], esc: .85 }); sombra(462, 330, 80);
  // el de los globos, por delante del título
  b('colgado', { en: [486, 184, 60], esc: .86, giro: -.35, alabeo: -.08 }); b('globos', { en: [486, 340, 60], esc: .66 });
  b('vigi', { en: [-470, 992, -10], esc: 74, giro: .35, alabeo: .1, borde: 1 }); b('vigi', { en: [-470, 992, 0], esc: 68, giro: .35, alabeo: .1 });
  document.title = document.title.startsWith('ERROR') ? document.title : 'listo';
});
