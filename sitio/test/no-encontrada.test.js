import test from 'node:test';
import assert from 'node:assert/strict';
import { crearPublico } from '../servidor/publico.js';

const srv = crearPublico();
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
test.after(() => { srv.close(); srv.closeAllConnections(); });

test('la 404 propia responde 404 en cualquier ruta y ofrece salidas que existen', async () => {
  for (const ruta of ['/no-existe', '/productos/otra/mas', '/<script>alert(1)</script>']) {
    const r = await fetch(base + ruta);
    assert.equal(r.status, 404, ruta);
    const t = await r.text();
    assert.match(t, /Vigi no encontró/);
    assert.doesNotMatch(t, /alert\(1\)|\{\{/);
    // Rutas absolutas: la página se ve igual a cualquier profundidad.
    for (const [, url] of t.matchAll(/(?:href|src|srcset)="([^"]+)"/g)) {
      if (/^(#|mailto:)/.test(url)) continue;
      assert.match(url, /^\//, url);
      assert.equal((await fetch(base + url)).status, 200, url);
    }
  }
});

test('Vigi 3D solo se carga en la 404 y pesa poco', async () => {
  assert.doesNotMatch(await (await fetch(`${base}/`)).text(), /vigi|404\.(js|css)/i);
  let total = 0;
  for (const f of ['/js/vigi.js', '/js/404.js', '/css/404.css', '/img/vigi-404.webp']) {
    const r = await fetch(base + f);
    assert.equal(r.status, 200, f);
    total += (await r.arrayBuffer()).byteLength;
  }
  assert.ok(total < 60 * 1024, `${total} bytes`);
});
