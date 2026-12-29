// Mejoras opcionales: menú de celular, pestañas y formulario. Sin JavaScript todo sigue funcionando.
document.documentElement.classList.add('js');

const menu = document.getElementById('menu');
const hamburguesa = document.querySelector('.hamburguesa');
if (menu && hamburguesa) {
  hamburguesa.hidden = false;
  const abrir = (si) => {
    menu.classList.toggle('abierto', si);
    hamburguesa.setAttribute('aria-expanded', String(si));
  };
  hamburguesa.addEventListener('click', () => abrir(!menu.classList.contains('abierto')));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu.classList.contains('abierto')) {
      abrir(false);
      hamburguesa.focus();
    }
  });
}

const grupo = document.querySelector('.pestanas');
if (grupo) {
  const paneles = [...grupo.querySelectorAll('article')];
  const lista = document.createElement('div');
  lista.className = 'lista-pestanas';
  lista.setAttribute('role', 'tablist');
  const botones = paneles.map((p, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.id = `tab-${p.id}`;
    b.textContent = p.querySelector('h3').textContent;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-controls', p.id);
    p.setAttribute('role', 'tabpanel');
    p.setAttribute('aria-labelledby', b.id);
    p.tabIndex = 0;
    b.addEventListener('click', () => elegir(i));
    lista.append(b);
    return b;
  });
  const elegir = (n) => {
    botones.forEach((b, i) => {
      b.setAttribute('aria-selected', String(i === n));
      b.tabIndex = i === n ? 0 : -1;
      paneles[i].hidden = i !== n;
    });
  };
  lista.addEventListener('keydown', (e) => {
    const actual = botones.indexOf(document.activeElement);
    const salto = { ArrowRight: actual + 1, ArrowLeft: actual - 1, Home: 0, End: botones.length - 1 }[e.key];
    if (salto === undefined) return;
    e.preventDefault();
    const n = (salto + botones.length) % botones.length;
    elegir(n);
    botones[n].focus();
  });
  grupo.prepend(lista);
  grupo.classList.add('con-pestanas');
  elegir(0);
}

const form = document.getElementById('solicitud');
if (form) {
  const aviso = document.getElementById('aviso');
  const archivo = form.elements.req;
  const casillas = [...form.querySelectorAll('input[name="modulos"]')];

  const marcar = (nombre, texto) => {
    const p = document.getElementById(`e-${nombre}`);
    const control = document.getElementById(nombre);
    if (!p || !control) return;
    p.textContent = texto;
    p.hidden = !texto;
    if (control.tagName !== 'FIELDSET') control.setAttribute('aria-invalid', String(!!texto));
    const ids = new Set((control.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean));
    if (texto) ids.add(p.id);
    else ids.delete(p.id);
    if (ids.size) control.setAttribute('aria-describedby', [...ids].join(' '));
    else control.removeAttribute('aria-describedby');
  };

  // Dependencias: al marcar un módulo se marca el que requiere; al quitar el requerido, se quita el dependiente.
  casillas.forEach((c) =>
    c.addEventListener('change', () => {
      if (c.checked && c.dataset.requiere) casillas.find((o) => o.value === c.dataset.requiere).checked = true;
      if (!c.checked) casillas.filter((o) => o.dataset.requiere === c.value).forEach((o) => (o.checked = false));
      marcar('modulos', '');
    }),
  );
  archivo?.addEventListener('change', () => marcar('req', archivo.files[0]?.size > 65536 ? 'El archivo .req supera los 64 KB.' : ''));

  // Al corregir un campo se quita su aviso; se vuelve a revisar al enviar.
  form.addEventListener('input', (e) => {
    if (e.target.getAttribute('aria-invalid') === 'true' && e.target !== archivo) marcar(e.target.id, '');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (archivo?.files[0]?.size > 65536) return archivo.focus();
    const boton = form.querySelector('button[type="submit"]');
    boton.disabled = true;
    try {
      const r = await fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } });
      if (r.ok && r.redirected) return location.assign(r.url);
      const { errores = {}, error = '' } = await r.json();
      ['nombre', 'empresa', 'correo', 'telefono', 'modulos', 'horario', 'comentario', 'req', 'consentimiento'].forEach((n) => marcar(n, errores[n] ?? ''));
      aviso.textContent = error || 'Revise los campos marcados.';
      aviso.hidden = false;
      (document.getElementById(Object.keys(errores)[0]) ?? aviso).focus();
    } catch {
      aviso.textContent = 'No se pudo enviar. Revise su conexión e inténtelo de nuevo.';
      aviso.hidden = false;
      aviso.focus();
    }
    boton.disabled = false;
  });
}
