'use strict';
const $ = (s) => document.querySelector(s);
const lista = $('#lista');
const dlg = $('#dlg');
const form = $('#form');
let estado = null;
let editando = null;
const visibles = new Set(); // ids con contraseña visible

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(metodo, ruta, cuerpo) {
  const r = await fetch(ruta, {
    method: metodo,
    headers: { 'X-Sim': '1', ...(cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Error ${r.status}`);
  return d;
}

function fila(k, v, copiar) {
  const btn = copiar ? `<button class="chico" data-copiar="${esc(copiar)}">Copiar</button>` : '';
  return `<div class="l"><span class="k">${k}</span><span class="v" title="${esc(v)}">${esc(v)}</span>${btn}</div>`;
}

function tarjeta(c, lan) {
  const verPass = visibles.has(c.id);
  const urlLan = `http://${lan}:${c.onvifPort}/onvif/device_service`;
  const urlLoc = `http://127.0.0.1:${c.onvifPort}/onvif/device_service`;
  const rtsp = `rtsp://${lan}:${estado.rtspPort}/${c.rtspPath}`;
  const vi = c.videoInfo;
  const info = vi ? `${vi.codec} ${vi.profile} ${vi.width}x${vi.height} @${vi.fps}fps` : '(sin datos)';
  const mini = c.hasSnapshot ? `<img class="mini" src="/api/cameras/${c.id}/snapshot.jpg?t=${Math.floor(Date.now() / 10000)}" alt="">` : '<div class="mini">sin miniatura</div>';
  return `<section class="cam">
    <div class="cam-top"><h3>${esc(c.name)} <small style="color:var(--muted)">#${c.id}</small></h3><span class="estado s-${c.status}">${c.status}</span></div>
    <div class="cuerpo">${mini}<div class="datos">
      ${fila('URL ONVIF (LAN)', urlLan, urlLan)}
      ${fila('URL ONVIF (local)', urlLoc, urlLoc)}
      ${fila('Host', lan, lan)}
      ${fila('Puerto ONVIF', c.onvifPort, String(c.onvifPort))}
      ${fila('RTSP', rtsp, rtsp)}
      ${fila('Usuario', c.username, c.username)}
      <div class="l"><span class="k">Contraseña</span><span class="v">${verPass ? esc(c.password) : '••••••••'}</span>
        <button class="chico" data-ver="${c.id}">${verPass ? 'Ocultar' : 'Mostrar'}</button>
        <button class="chico" data-copiar="${esc(c.password)}">Copiar</button></div>
      ${c.ptz ? fila('PTZ', c.ptzPos ? `x ${c.ptzPos.x.toFixed(2)}  y ${c.ptzPos.y.toFixed(2)}  zoom ${c.ptzPos.zoom.toFixed(2)}` : 'activo (al iniciar)') : ''}
      ${fila('Modo', c.mode ? (c.mode === 'copy' ? 'copy (sin recodificar)' : 'transcode (H.264 Main)') + (c.desdeCache ? ', desde caché (copy)' : '') : '-')}
      ${fila('Video', `${info} - ${c.video}`)}
    </div></div>
    ${c.status === 'preparando' ? `<div class="preparando">Preparando video… ${c.progreso ?? 0} %<progress max="100" value="${c.progreso ?? 0}"></progress></div>` : ''}
    ${c.nota ? `<div class="nota">${esc(c.nota)}</div>` : ''}
    ${c.error ? `<div class="msg-error">${esc(c.error)}</div>` : ''}
    <div class="acciones">
      ${c.running ? `<button data-accion="stop" data-id="${c.id}">Detener</button>` : `<button class="primario" data-accion="start" data-id="${c.id}">Iniciar</button>`}
      <button data-accion="edit" data-id="${c.id}">Editar</button>
      <button data-accion="del" data-id="${c.id}">Eliminar</button>
    </div>
  </section>`;
}

function avisos(s) {
  const a = [];
  if (!s.ffmpeg.ok) a.push('No se encontró ffmpeg/ffprobe. Instálelo con <code>scripts\\descargar-ffmpeg.ps1</code> o <code>winget install --id Gyan.FFmpeg -e</code>.');
  if (!s.mediamtx.exists) a.push('Falta MediaMTX. Ejecute <code>scripts\\descargar-mediamtx.ps1</code>.');
  else if (!s.mediamtx.running) a.push('MediaMTX no está corriendo: ' + esc(s.mediamtx.error || ''));
  if (!s.discovery.ok) a.push(esc(s.discovery.error || 'Discovery no disponible: agregue la cámara manualmente'));
  $('#avisos').innerHTML = a.map((t) => `<div class="aviso">${t}</div>`).join('');
}

function pintar() {
  if (!estado) return;
  avisos(estado);
  const lan = estado.advertiseIp;
  lista.innerHTML = estado.cameras.length
    ? estado.cameras.map((c) => tarjeta(c, lan)).join('')
    : '<p class="vacio">Todavía no hay cámaras. Creá una con "Nueva cámara".</p>';
}

async function refrescar() {
  if (dlg.open) return;
  try {
    estado = await (await fetch('/api/state')).json();
    pintar();
  } catch {
    /* servidor caído momentáneamente */
  }
}

lista.addEventListener('click', async (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  if (b.dataset.copiar !== undefined) {
    try { await navigator.clipboard.writeText(b.dataset.copiar); b.textContent = 'Copiado'; setTimeout(() => (b.textContent = 'Copiar'), 1200); } catch { /* nada */ }
    return;
  }
  if (b.dataset.ver) {
    const id = Number(b.dataset.ver);
    visibles.has(id) ? visibles.delete(id) : visibles.add(id);
    return pintar();
  }
  const id = Number(b.dataset.id);
  try {
    if (b.dataset.accion === 'start') await api('POST', `/api/cameras/${id}/start`);
    else if (b.dataset.accion === 'stop') await api('POST', `/api/cameras/${id}/stop`);
    else if (b.dataset.accion === 'del') {
      if (!confirm('¿Eliminar esta cámara?')) return;
      await api('DELETE', `/api/cameras/${id}`);
    } else if (b.dataset.accion === 'edit') return abrirForm(estado.cameras.find((c) => c.id === id));
  } catch (e) {
    alert(e.message);
  }
  refrescar();
});

async function abrirForm(cam) {
  editando = cam || null;
  form.reset();
  $('#err').textContent = '';
  $('#prog').hidden = true;
  $('#dlgTitulo').textContent = cam ? `Editar ${cam.name}` : 'Nueva cámara';
  const vids = await (await fetch('/api/videos')).json();
  const sel = form.videoSel;
  sel.innerHTML = '<option value="">(ninguno)</option>' + vids.map((v) => `<option value="${esc(v.name)}">${esc(v.name)} (${(v.size / 1048576).toFixed(1)} MB)</option>`).join('');
  if (cam) {
    for (const k of ['name', 'manufacturer', 'model', 'username', 'password', 'onvifPort']) form[k].value = cam[k] ?? '';
    form.forceTranscode.checked = !!cam.forceTranscode;
    form.ptz.checked = !!cam.ptz; // las cámaras existentes sin el campo quedan sin PTZ
    const nombre = cam.video.split(/[\\/]/).pop();
    if (cam.video.toLowerCase().includes('\\data\\videos\\') && vids.some((v) => v.name === nombre)) sel.value = nombre;
    else form.videoRuta.value = cam.video;
  }
  dlg.showModal();
}

$('#btnNueva').onclick = () => abrirForm(null);
$('#btnCancelar').onclick = () => dlg.close();

function subir(archivo) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('PUT', `/api/videos/${encodeURIComponent(archivo.name)}`);
    x.setRequestHeader('X-Sim', '1');
    const p = $('#prog');
    p.hidden = false;
    x.upload.onprogress = (e) => { if (e.lengthComputable) p.value = (e.loaded / e.total) * 100; };
    x.onload = () => {
      let d = {};
      try { d = JSON.parse(x.responseText); } catch { /* nada */ }
      x.status === 200 ? resolve(d.name) : reject(new Error(d.error || `Error ${x.status}`));
    };
    x.onerror = () => reject(new Error('Falló la subida'));
    x.send(archivo);
  });
}

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const err = $('#err');
  err.textContent = '';
  $('#btnGuardar').disabled = true;
  try {
    let video = form.videoRuta.value.trim() || form.videoSel.value;
    const arch = form.archivo.files[0];
    if (arch) video = await subir(arch);
    if (!video && editando) video = undefined;
    const cuerpo = {
      name: form.name.value, manufacturer: form.manufacturer.value, model: form.model.value,
      username: form.username.value, password: form.password.value, onvifPort: form.onvifPort.value,
      forceTranscode: form.forceTranscode.checked, ptz: form.ptz.checked, video,
    };
    if (editando) await api('PUT', `/api/cameras/${editando.id}`, cuerpo);
    else await api('POST', '/api/cameras', cuerpo);
    dlg.close();
    refrescar();
  } catch (e) {
    err.textContent = e.message;
  } finally {
    $('#btnGuardar').disabled = false;
  }
});

refrescar();
setInterval(refrescar, 2000);
