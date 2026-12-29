import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import { crearPublico } from '../servidor/publico.js';
import { MODULOS } from '../servidor/modulos.js';
import { RAIZ } from '../servidor/config.js';
import { abrir, borrar, cerrar, pedir, temporal } from './ayuda.js';

const PUERTO = 8190;
const PUERTO_PESO = 8196;
const PAGINAS = ['/', '/productos', '/quienes-somos', '/licencia', '/licencia/gracias', '/demo', '/demo/gracias', '/privacidad'];
const CAPTURAS = ['consola', 'video', 'grabacion', 'mapas', 'alarmas', 'automatizaciones', 'acceso', 'credenciales', 'informes', 'telefonia'];
let dir, servidor, empresa;

before(async () => {
  dir = temporal();
  empresa = path.join(dir, 'empresa.json');
  fs.writeFileSync(empresa, fs.readFileSync(path.join(RAIZ, 'empresa.json')));
  fs.cpSync(path.join(RAIZ, 'publico'), path.join(dir, 'publico'), { recursive: true });
  for (const c of CAPTURAS) fs.rmSync(path.join(dir, 'publico', 'img', 'capturas', `${c}.webp`), { force: true });
  fs.mkdirSync(path.join(dir, 'datos'));
  fs.writeFileSync(path.join(dir, 'datos', 'clave.json'), '{"secreto":"NO-DEBE-SALIR"}');
  servidor = await abrir(crearPublico({ datos: path.join(dir, 'datos'), empresa, publico: path.join(dir, 'publico') }), PUERTO);
});
after(async () => {
  await cerrar(servidor);
  borrar(dir);
});

test('páginas, enlaces internos y anclas sin rotos, sin recursos externos ni estilos en línea', async () => {
  const html = new Map();
  for (const p of PAGINAS) {
    const r = await pedir(PUERTO, p);
    assert.equal(r.estado, 200, p);
    html.set(p, r.texto);
  }
  for (const [p, t] of html) {
    assert.match(t, /<title>[^<]+<\/title>/);
    assert.match(t, /name="description" content="[^"]+"/);
    assert.match(t, /property="og:title"/);
    assert.doesNotMatch(t, /\{\{|\}\}/, `plantilla sin resolver en ${p}`);
    assert.doesNotMatch(t, /\sstyle=|<style|\son\w+=|<script(?![^>]*\ssrc=)/, `código en línea en ${p}`);
    assert.doesNotMatch(t, /(src|href|srcset|action)="(https?:)?\/\//, `recurso externo en ${p}`);
    assert.doesNotMatch(t.replace(/<[^>]*>/g, ''), /[¡!]|prueba gratis/i, `texto en ${p}`);
    assert.equal((t.match(/<h1/g) ?? []).length, 1, `un h1 en ${p}`);
    for (const [, url] of t.matchAll(/(?:src|href|srcset)="([^"]+)"/g)) {
      if (url.startsWith('mailto:')) continue;
      const [ruta, ancla] = url.split('#');
      const destino = ruta || p;
      if (ruta) assert.equal((await pedir(PUERTO, ruta)).estado, 200, `${p} -> ${url}`);
      if (ancla) assert.match(html.get(destino), new RegExp(`id="${ancla}"`), `ancla ${url} en ${p}`);
    }
  }
  const css = (await pedir(PUERTO, '/css/estilo.css')).texto;
  assert.doesNotMatch(css, /url\(['"]?(https?:)?\/\/|@import/);
  for (const [, url] of css.matchAll(/url\('([^']+)'\)/g)) assert.equal((await pedir(PUERTO, url)).estado, 200, url);
  assert.doesNotMatch((await pedir(PUERTO, '/js/sitio.js')).texto, /https?:\/\/|document\.cookie|localStorage/);
});

test('cabeceras de seguridad, sin cookies, ETag, compresión, salud, 404 y métodos', async () => {
  const r = await pedir(PUERTO, '/');
  assert.match(r.cabeceras['content-security-policy'], /default-src 'none'/);
  assert.match(r.cabeceras['content-security-policy'], /frame-ancestors 'none'/);
  assert.doesNotMatch(r.cabeceras['content-security-policy'], /unsafe/);
  assert.equal(r.cabeceras['x-content-type-options'], 'nosniff');
  assert.ok(r.cabeceras['referrer-policy'] && r.cabeceras['permissions-policy']);
  assert.equal(r.cabeceras['set-cookie'], undefined);
  const br = await pedir(PUERTO, '/css/estilo.css', { headers: { 'accept-encoding': 'br' } });
  assert.equal(br.cabeceras['content-encoding'], 'br');
  assert.ok(zlib.brotliDecompressSync(br.buf).toString().includes('Rajdhani'));
  const otra = await pedir(PUERTO, '/css/estilo.css', { headers: { 'accept-encoding': 'br', 'if-none-match': br.cabeceras.etag } });
  assert.equal(otra.estado, 304);
  assert.equal((await pedir(PUERTO, '/salud')).estado, 200);
  const no = await pedir(PUERTO, '/no-existe');
  assert.equal(no.estado, 404);
  assert.match(no.texto, /encontrada/);
  assert.equal((await pedir(PUERTO, '/', { method: 'DELETE' })).estado, 405);
  assert.equal((await pedir(PUERTO, '/', { method: 'HEAD' })).buf.length, 0);
});

/** GET escrito a mano: permite rutas que el cliente de Node rechaza o normaliza. */
const crudo = (ruta) =>
  new Promise((resolve, reject) => {
    const s = net.connect(PUERTO, '127.0.0.1', () => s.end(`GET ${ruta} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
    let t = '';
    s.on('data', (d) => (t += d));
    s.on('close', () => resolve(t));
    s.on('error', reject);
  });

test('no se puede salir de publico/ ni llegar a la bandeja o a los datos', async () => {
  const rutas = [
    '/../empresa.json', '/..%2fempresa.json', '/%2e%2e/empresa.json', '/img/..%2f..%2fempresa.json', '/img/%252e%252e/x.css',
    '/..\\servidor\\index.js', '/img%5c..%5c..%5cservidor%5cindex.js', '/css/estilo.css%00.png', '/css/estilo.css::$DATA',
    '/C:/Windows/win.ini', '//etc/passwd', '/css/', '/css/nul', '/servidor/index.js', '/plantillas/inicio.html', '/empresa.json',
    '/datos/clave.json', '/clave.json', '/%E0%A4%A', '/css/estilo.css.', '/.env',
  ];
  for (const ruta of rutas) {
    const t = await crudo(ruta);
    assert.match(t, /^HTTP\/1\.1 (404|400)/, ruta);
    assert.doesNotMatch(t, /NO-DEBE-SALIR|createServer|"historia"/, ruta);
  }
  for (const ruta of ['/bandeja.css', '/ingresar', '/solicitud/SOL-20260101-00000000', '/salir']) assert.equal((await pedir(PUERTO, ruta)).estado, 404, ruta);
});

test('empresa.json vacío oculta el bloque; completo lo muestra escapado, sin reiniciar', async () => {
  const vacio = (await pedir(PUERTO, '/quienes-somos')).texto;
  assert.doesNotMatch(vacio, /id="empresa"|mailto:|La empresa/);
  fs.writeFileSync(empresa, JSON.stringify({ nombre: 'Ficticia <b>SpA</b>', historia: 'Historia {{titulo}}', ciudad: 'Ciudad Ficticia', correo: 'hola@ejemplo.invalid', telefono: '+00 000 000' }));
  const lleno = (await pedir(PUERTO, '/quienes-somos')).texto;
  assert.match(lleno, /id="empresa"/);
  assert.match(lleno, /Ficticia &lt;b&gt;SpA/);
  assert.match(lleno, /Historia \{\{titulo\}\}/);
  assert.match(lleno, /Ciudad Ficticia/);
  assert.match(lleno, /mailto:hola@ejemplo\.invalid/);
  assert.match((await pedir(PUERTO, '/privacidad')).texto, /hola@ejemplo\.invalid/);
  fs.writeFileSync(empresa, JSON.stringify({ nombre: '', historia: '', ciudad: '', correo: '', telefono: '+00 111' }));
  const parcial = (await pedir(PUERTO, '/quienes-somos')).texto;
  assert.match(parcial, /\+00 111/);
  assert.doesNotMatch(parcial, /mailto:|>Ciudad</);
  fs.writeFileSync(empresa, 'no es json');
  assert.equal((await pedir(PUERTO, '/quienes-somos')).estado, 200);
});

test('las capturas aparecen solo si el archivo existe', async () => {
  const sin = (await pedir(PUERTO, '/productos')).texto;
  assert.doesNotMatch(sin, /img\/capturas/);
  assert.match((await pedir(PUERTO, '/')).texto, /class="esquema"/);
  for (const c of ['consola', 'video']) fs.writeFileSync(path.join(dir, 'publico', 'img', 'capturas', `${c}.webp`), 'RIFF');
  const inicio = (await pedir(PUERTO, '/')).texto;
  assert.match(inicio, /capturas\/consola\.webp" width="1440" height="900" fetchpriority="high" alt="[^"]+"/);
  assert.match((await pedir(PUERTO, '/productos')).texto, /capturas\/video\.webp" width="1120" height="700" loading="lazy" alt="[^"]+"/);
  assert.equal(inicio.match(/<figcaption>/g).length, 1);
  for (const c of ['consola', 'video']) fs.rmSync(path.join(dir, 'publico', 'img', 'capturas', `${c}.webp`));
});

test('peso de la primera visita de cada página bajo 600 KB (fuentes y capturas reales incluidas)', async (t) => {
  // Servidor aparte sobre la carpeta pública real, con sus capturas.
  const real = await abrir(crearPublico({ datos: path.join(dir, 'datos'), empresa }), PUERTO_PESO);
  t.after(() => cerrar(real));
  for (const c of CAPTURAS) assert.ok(fs.existsSync(path.join(RAIZ, 'publico', 'img', 'capturas', `${c}.webp`)), c);
  const vistas = (await pedir(PUERTO_PESO, '/productos')).texto + (await pedir(PUERTO_PESO, '/')).texto;
  for (const c of CAPTURAS) assert.match(vistas, new RegExp(`capturas/${c}\\.webp`), c);
  for (const p of ['/', '/productos']) assert.equal((await pedir(PUERTO_PESO, p)).texto.match(/Pantallas de OmniGuard con datos y escenas simulados/g).length, 1, p);
  const gz = { 'accept-encoding': 'br' };
  for (const p of [...PAGINAS, '/no-existe']) {
    const r = await pedir(PUERTO_PESO, p, { headers: gz });
    const html = zlib.brotliDecompressSync(r.buf).toString();
    const urls = new Set([...html.matchAll(/(?:<img[^>]*src|<script src|<link rel="(?:icon|stylesheet)"[^>]*href)="(\/[^"]+)"/g)].map((m) => m[1]));
    for (const f of ['/fuentes/Rajdhani-Bold.ttf', '/fuentes/Rajdhani-Medium.ttf']) urls.add(f);
    let comprimido = r.buf.length;
    let plano = Buffer.byteLength(html);
    for (const u of urls) {
      comprimido += (await pedir(PUERTO_PESO, u, { headers: gz })).buf.length;
      plano += (await pedir(PUERTO_PESO, u)).buf.length;
    }
    t.diagnostic(`${p}: ${(comprimido / 1024).toFixed(1)} KB con compresión, ${(plano / 1024).toFixed(1)} KB sin ella, ${urls.size + 1} solicitudes`);
    assert.ok(plano < 600 * 1024);
  }
});

test('los módulos del sitio coinciden con los del producto', (t) => {
  const archivo = path.join(RAIZ, '..', 'server', 'src', 'services', 'modules.js');
  if (!fs.existsSync(archivo)) return t.skip('no está el código del producto');
  const bloque = /OPTIONAL_MODULES = \[([\s\S]*?)\n\];/.exec(fs.readFileSync(archivo, 'utf8'))[1];
  const producto = [...bloque.matchAll(/key: '(\w+)', name: '([^']+)', description: '([^']+)'(?:, requires: '(\w+)')?/g)].map(([, key, name, description, requires]) => ({
    key, name, description, ...(requires && { requires }),
  }));
  assert.deepEqual(MODULOS, producto);
});
