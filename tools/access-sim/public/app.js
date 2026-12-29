'use strict';
const $ = (s) => document.querySelector(s);
const lista = $('#lista');
const dlg = $('#dlg');
const form = $('#form');
const devices = new Map();
let editando = null; // id o null (nuevo)
let defaults = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KIND = { reader: 'Lector', controller: 'Controladora', io: 'E/S' };
const CONN = { disconnected: 'Desconectado', connecting: 'Conectando…', connected: 'Conectado', error: 'Error' };

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 4000);
}

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Error ${r.status}`);
  return data;
}
const accion = (id, a, body = {}) => api('POST', `/api/devices/${id}/${a}`, body).catch((e) => toast(e.message));

const TIPO_IN = { door: 'Puerta', rex: 'Botón', tamper: 'Tamper', alarm: 'Alarma', generic: 'Genérica' };
const TIPO_OUT = { lock: 'Cerradura', siren: 'Sirena', light: 'Luz', generic: 'Genérica' };
const MOTIVO = { forced: 'Puerta forzada', held_open: 'Abierta demasiado tiempo', tamper: 'Tamper', alarm: 'Alarma' };
const escSel = new Map(); // id de dispositivo -> entrada elegida para los escenarios

function tarjeta(d) {
  const c = d.conn.state;
  const conectado = c === 'connected';
  const io = d.io;
  const sal = (n) => io.outputs[n - 1];
  const entradas = io.inputs
    .map((e, i) => `<div class="fila-io ${d.inputState[i] ? 'act' : ''}"><span class="n">E${e.n}</span><span class="tipo">${TIPO_IN[e.type]} ${e.contact}</span>
      <span class="nom">${esc(e.name)}${e.output ? ` <span class="asoc">→ S${e.output} ${esc(sal(e.output)?.name)}</span>` : ''}</span>
      <button class="chico" data-act="press" data-n="${e.n}">Pulsar</button>
      <label class="sw"><input type="checkbox" data-act="input" data-n="${e.n}" ${d.inputState[i] ? 'checked' : ''}><span></span></label></div>`)
    .join('');
  const leds = io.outputs
    .map((o, i) => {
      const act = d.outputState[i] !== (o.idle === 'on');
      const ins = io.inputs.filter((e) => e.output === o.n).map((e) => `E${e.n}`);
      return `<div class="led ${act ? 'on' : ''}"><i></i><b>S${o.n}</b> ${esc(o.name)}<small>${TIPO_OUT[o.type]} · ${o.pulseSec} s · reposo ${o.idle === 'on' ? 'on' : 'off'}</small><small>${ins.length ? '← ' + ins.join(', ') : '(sin entradas)'}</small></div>`;
    })
    .join('') || '<span class="sub">Sin salidas</span>';
  const cmds = d.commands.map((x) => `<div>${esc(x.t)}  salida ${x.output || '-'}  ${esc(x.action)}${x.raw ? '  ' + esc(x.raw) : ''}</div>`).join('') || '<div>Sin comandos recibidos</div>';
  const log = d.activity.map((x) => `<div class="${x.dir}">${esc(x.t)} ${x.dir === 'out' ? '→' : x.dir === 'in' ? '←' : '•'} ${esc(x.topic)} ${esc(x.payload)}</div>`).join('') || '<div>Sin actividad</div>';
  const puertas = io.inputs.filter((e) => e.type === 'door');
  const elegida = puertas.some((e) => e.n === escSel.get(d.id)) ? escSel.get(d.id) : puertas[0]?.n;
  const selector = puertas.length > 1
    ? `<select data-act="escsel">${puertas.map((e) => `<option value="${e.n}" ${e.n === elegida ? 'selected' : ''}>E${e.n} ${esc(e.name)}</option>`).join('')}</select>`
    : '';
  const motivos = d.alarmReasons.map((m) => `<span class="motivo">${MOTIVO[m.reason] || esc(m.reason)} (E${m.input})</span>`).join('');
  const manual = d.manualAlarm ? '<span class="motivo">Alarma forzada manualmente</span>' : '';
  return `<div class="dev-top"><h3>${esc(d.name)}</h3><span class="estado s-${c}">${CONN[c]}</span></div>
    <div class="sub">${KIND[d.kind]} · mqtt://${esc(d.host)}:${d.port} · ID ${esc(d.deviceId)} · usuario ${esc(d.username) || '(vacío)'} · ${d.hasPassword ? 'con contraseña' : 'sin contraseña'}</div>
    ${d.conn.error ? `<div class="msg-error">${esc(d.conn.error)}</div>` : ''}
    ${d.warnings.map((w) => `<div class="advert">⚠ ${esc(w)}</div>`).join('')}
    <div class="acciones">
      ${c === 'disconnected' || c === 'error' ? '<button class="primario" data-act="connect">Conectar</button>' : '<button data-act="disconnect">Desconectar</button>'}
      <button data-act="edit">Editar</button><button data-act="dup">Duplicar</button><button class="peligro" data-act="del">Eliminar</button>
    </div>
    <div class="sec"><h4>Estado publicado</h4>
      <div class="fila-io"><span class="nom ${d.alarm ? 'txt-alarma' : ''}">${d.alarm ? 'ALARMA' : 'En línea'}</span>${manual}${motivos}</div>
      <div class="fila-io"><span class="nom">Forzar alarma</span><label class="sw"><input type="checkbox" data-act="alarm" ${d.manualAlarm ? 'checked' : ''}><span></span></label></div>
    </div>
    <div class="sec"><h4>Entradas (activa = activada lógicamente; NC: contacto abierto)</h4>${entradas}</div>
    <div class="sec"><h4>Salidas</h4><div class="leds">${leds}</div><div class="cmds">${cmds}</div></div>
    <div class="sec"><h4>Lector de tarjetas</h4>
      <div class="acciones">
        ${tarjetas.map((t) => `<button class="primario" data-act="present" data-card="${esc(t.id)}" ${conectado ? '' : 'disabled'}>Simular acceso — ${esc(t.name)}</button>`).join('')}
        <button class="peligro" data-act="present-unknown" ${conectado ? '' : 'disabled'}>Simular acceso denegado</button>
      </div>
      <div class="sub" style="margin-top:6px">${tarjetas.length ? '' : 'Crea una tarjeta en «Tarjetas virtuales». '}${d.card ? `Tarjeta sobre el lector: ${esc(d.card.name)}` : 'Sin tarjeta sobre el lector.'}</div>
    </div>
    <div class="sec"><h4>Escenarios</h4>
      <div class="acciones">
        ${selector}
        <button data-act="scn" data-n="forzada" ${conectado && !d.scenario && puertas.length ? '' : 'disabled'}>Puerta forzada</button>
        <button data-act="scn" data-n="abierta" ${conectado && !d.scenario && puertas.length ? '' : 'disabled'}>Puerta abierta demasiado tiempo</button>
      </div>
      ${puertas.length ? '' : '<div class="sub" style="margin-top:6px">No hay entradas de tipo sensor de puerta.</div>'}
      ${d.scenario ? `<div class="badge">En curso: ${esc(d.scenario)}</div>` : ''}
      <div class="sub" style="margin-top:6px">Puerta física simulada: ${d.physicalDoor ? 'activa' : 'desactivada (se habilita en Editar)'}</div>
    </div>
    <div class="sec"><details ${abiertos.has(d.id) ? 'open' : ''} data-id="${d.id}"><summary>Registro de actividad (${d.activity.length})</summary><div class="log">${log}</div></details></div>`;
}
const abiertos = new Set();
function pintar(d) {
  devices.set(d.id, d);
  let el = lista.querySelector(`[data-dev="${d.id}"]`);
  if (!el) {
    el = document.createElement('div');
    el.className = 'dev';
    el.dataset.dev = d.id;
    lista.appendChild(el);
  }
  el.classList.toggle('alarma', d.alarm);
  el.innerHTML = tarjeta(d);
  vacio();
}
function vacio() {
  let v = lista.querySelector('.vacio');
  if (!devices.size && !v) lista.insertAdjacentHTML('afterbegin', '<div class="vacio">No hay dispositivos. Creá uno con "Nuevo dispositivo".</div>');
  else if (devices.size && v) v.remove();
}

function conectarSSE() {
  const es = new EventSource('/api/events');
  const estado = $('#sse');
  es.addEventListener('open', () => { estado.textContent = 'Simulador activo'; estado.className = 'estado s-connected'; });
  es.addEventListener('error', () => { estado.textContent = 'Sin conexión con el simulador'; estado.className = 'estado s-error'; });
  es.addEventListener('init', (e) => {
    devices.clear();
    lista.innerHTML = '';
    for (const d of JSON.parse(e.data)) pintar(d);
    vacio();
  });
  es.addEventListener('system', (e) => {
    const { action } = JSON.parse(e.data);
    if (action === 'stop') {
      es.close(); // detenido: no reintentar
      estado.textContent = 'Simulador detenido';
      estado.className = 'estado s-desconectado';
      toast('Simulador detenido. Para volver a usarlo, ejecutá iniciar-simulador-acceso.cmd.');
    } else {
      estado.textContent = 'Reiniciando…';
      estado.className = 'estado s-connecting';
      toast('Reiniciando el simulador…'); // EventSource reconecta solo cuando vuelve
    }
  });
  es.addEventListener('cards', (e) => {
    tarjetas = JSON.parse(e.data);
    pintarTarjetas();
    for (const d of devices.values()) pintar(d);
  });
  es.addEventListener('device', (e) => {
    pintar(JSON.parse(e.data));
    pintarTarjetas();
  });
  es.addEventListener('removed', (e) => {
    const { id } = JSON.parse(e.data);
    devices.delete(id);
    lista.querySelector(`[data-dev="${id}"]`)?.remove();
    vacio();
  });
}

// ---------- control del simulador ----------
$('#reiniciar').addEventListener('click', () => {
  if (!confirm('¿Reiniciar el simulador? Los dispositivos se desconectan y vuelven a conectar.')) return;
  api('POST', '/api/system/restart').catch((e) => toast(e.message));
});
$('#detener').addEventListener('click', () => {
  if (!confirm('¿Detener el simulador? Los dispositivos se desconectan de OmniGuard.')) return;
  api('POST', '/api/system/stop').catch((e) => toast(e.message));
});

// ---------- acciones de tarjeta ----------
lista.addEventListener('toggle', (e) => {
  const det = e.target;
  if (det.tagName === 'DETAILS' && det.dataset.id) det.open ? abiertos.add(det.dataset.id) : abiertos.delete(det.dataset.id);
}, true);

lista.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const id = b.closest('[data-dev]').dataset.dev;
  const d = devices.get(id);
  const n = b.dataset.n;
  switch (b.dataset.act) {
    case 'connect': accion(id, 'connect'); break;
    case 'disconnect': accion(id, 'disconnect'); break;
    case 'press': accion(id, 'press', { input: Number(n) }); break;
    case 'scn': accion(id, 'scenario', { name: n, ...(b.closest('.acciones').querySelector('select') ? { input: Number(b.closest('.acciones').querySelector('select').value) } : {}) }); break;
    case 'present': accion(id, 'present', b.dataset.card ? { cardId: b.dataset.card } : {}); break;
    case 'present-unknown': accion(id, 'present-unknown'); break;
    case 'dup': accion(id, 'duplicate'); break;
    case 'edit': abrirForm(d); break;
    case 'del':
      if (confirm(`¿Eliminar el dispositivo "${d.name}"? Esta acción no se puede deshacer.`)) {
        api('DELETE', `/api/devices/${id}`).catch((er) => toast(er.message));
      }
      break;
  }
});
lista.addEventListener('change', (e) => {
  const s = e.target.closest('select[data-act="escsel"]');
  if (s) { escSel.set(s.closest('[data-dev]').dataset.dev, Number(s.value)); return; }
  const i = e.target.closest('input[data-act]');
  if (!i) return;
  const id = i.closest('[data-dev]').dataset.dev;
  if (i.dataset.act === 'alarm') accion(id, 'alarm', { on: i.checked });
  else if (i.dataset.act === 'input') accion(id, 'input', { input: Number(i.dataset.n), state: i.checked });
});

// ---------- formulario ----------
let formIo = { inputs: [], outputs: [] };
const opts = (obj, sel) => Object.entries(obj).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${v}</option>`).join('');

function ajustarIo(nIn, nOut) {
  while (formIo.inputs.length < nIn) { const n = formIo.inputs.length + 1; formIo.inputs.push({ n, name: `Entrada ${n}`, type: 'generic', contact: 'NO', output: null }); }
  formIo.inputs.length = nIn;
  while (formIo.outputs.length < nOut) { const n = formIo.outputs.length + 1; formIo.outputs.push({ n, name: `Salida ${n}`, type: 'generic', pulseSec: 3, idle: 'off' }); }
  formIo.outputs.length = nOut;
  for (const e of formIo.inputs) if (e.output && e.output > nOut) e.output = null;
}

function pintarTablas() {
  const nOut = formIo.outputs.length;
  $('#tb-in tbody').innerHTML = formIo.inputs.map((e, i) => `<tr data-i="${i}">
    <td>E${e.n}</td>
    <td><input data-f="name" maxlength="40" value="${esc(e.name)}"></td>
    <td><select data-f="type">${opts(TIPO_IN, e.type)}</select></td>
    <td><select data-f="contact">${opts({ NO: 'NA (normal abierto)', NC: 'NC (normal cerrado)' }, e.contact)}</select></td>
    <td><select data-f="output"><option value="">(ninguna)</option>${formIo.outputs.map((o) => `<option value="${o.n}" ${o.n === e.output ? 'selected' : ''}>S${o.n} ${esc(o.name)}</option>`).join('')}</select></td>
    <td><input data-f="heldOpenSec" type="number" min="5" max="3600" value="${e.type === 'door' ? e.heldOpenSec ?? 30 : ''}" ${e.type === 'door' ? '' : 'disabled'}></td></tr>`).join('') || '<tr><td colspan="6">Sin entradas</td></tr>';
  $('#tb-out tbody').innerHTML = formIo.outputs.map((o, i) => `<tr data-i="${i}">
    <td>S${o.n}</td>
    <td><input data-f="name" maxlength="40" value="${esc(o.name)}"></td>
    <td><select data-f="type">${opts(TIPO_OUT, o.type)}</select></td>
    <td><input data-f="pulseSec" type="number" min="1" max="600" step="1" value="${o.pulseSec}"></td>
    <td><select data-f="idle">${opts({ off: 'Apagada (off)', on: 'Encendida (on)' }, o.idle)}</select></td></tr>`).join('') || `<tr><td colspan="5">Sin salidas${nOut ? '' : ''}</td></tr>`;
}

function editarTabla(e, esChange) {
  const el = e.target.closest('[data-f]');
  if (!el) return;
  const tr = el.closest('tr');
  const lista = tr.closest('table').id === 'tb-in' ? formIo.inputs : formIo.outputs;
  const it = lista[Number(tr.dataset.i)];
  const f = el.dataset.f;
  if (f === 'output') it.output = el.value ? Number(el.value) : null;
  else if (f === 'heldOpenSec' || f === 'pulseSec') it[f] = Number(el.value);
  else it[f] = el.value;
  if (f === 'type' && it.type === 'door' && it.heldOpenSec === undefined) it.heldOpenSec = 30;
  if (esChange && (f === 'type' || f === 'name')) pintarTablas();
}
$('#tb-in').addEventListener('input', (e) => editarTabla(e, false));
$('#tb-in').addEventListener('change', (e) => editarTabla(e, true));
$('#tb-out').addEventListener('input', (e) => editarTabla(e, false));
$('#tb-out').addEventListener('change', (e) => editarTabla(e, true));

function cambioCantidad() {
  const nIn = Math.min(32, Math.max(1, Number(form.elements.inputs.value) || 1));
  const nOut = Math.min(16, Math.max(0, Number(form.elements.outputs.value) || 0));
  ajustarIo(nIn, nOut);
  pintarTablas();
}
form.elements.inputs.addEventListener('change', cambioCantidad);
form.elements.outputs.addEventListener('change', cambioCantidad);

async function abrirForm(d) {
  if (!defaults) defaults = await api('GET', '/api/defaults');
  editando = d ? d.id : null;
  const v = d ?? { ...defaults.base, hasPassword: false };
  $('#dlg-titulo').textContent = d ? 'Editar dispositivo' : 'Nuevo dispositivo';
  for (const k of ['name', 'host', 'port', 'deviceId', 'username', 'kind', 'inputs', 'outputs', 'healthInterval']) form.elements[k].value = v[k] ?? '';
  form.elements.password.value = '';
  $('#pw-nota').textContent = d?.hasPassword ? '(dejá vacío para conservar la actual)' : '';
  formIo = JSON.parse(JSON.stringify(v.io));
  form.elements.autoConnect.checked = !!v.autoConnect;
  form.elements.physicalDoor.checked = !!v.physicalDoor;
  $('#form-error').textContent = '';
  $('#form-warn').textContent = '';
  pintarTablas();
  dlg.showModal();
}
$('#nuevo').addEventListener('click', () => abrirForm(null));
$('#cancelar').addEventListener('click', () => dlg.close());
form.elements.kind.addEventListener('change', () => {
  if (editando) return;
  const k = defaults?.porTipo[form.elements.kind.value];
  if (k) {
    form.elements.inputs.value = k.inputs;
    form.elements.outputs.value = k.outputs;
    formIo = JSON.parse(JSON.stringify(k.io));
    pintarTablas();
  }
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = form.elements;
  const io = JSON.parse(JSON.stringify(formIo));
  for (const x of io.inputs) if (x.type !== 'door') delete x.heldOpenSec;
  const body = {
    name: f.name.value, host: f.host.value, port: Number(f.port.value), deviceId: f.deviceId.value, username: f.username.value,
    kind: f.kind.value, inputs: Number(f.inputs.value), outputs: Number(f.outputs.value),
    io, healthInterval: Number(f.healthInterval.value),
    autoConnect: f.autoConnect.checked, physicalDoor: f.physicalDoor.checked,
  };
  if (f.password.value) body.password = f.password.value;
  try {
    const r = await (editando ? api('PUT', `/api/devices/${editando}`, body) : api('POST', '/api/devices', body));
    dlg.close();
    if (r.warnings?.length) toast(`Guardado con advertencias: ${r.warnings.join(' | ')}`);
  } catch (er) {
    $('#form-error').textContent = er.message;
  }
});

conectarSSE();

// ---------- tarjetas virtuales ----------
const tjLista = $('#tj-lista');
let tarjetas = [];
const COMM = { 0: 'plano', 1: 'MAC', 3: 'cifrado' };
function pintarTarjetas() {
  const devs = [...devices.values()];
  tjLista.innerHTML = tarjetas.map((t) => {
    const apps = t.apps.length
      ? t.apps.map((a) => `<div class="app">Aplicación ${esc(a.aid)} · ${a.keys} claves · ${a.files.length ? a.files.map((f) => `archivo ${f.file} (${f.type === 'backup' ? 'backup' : 'estándar'}, ${COMM[f.comm] ?? f.comm}, ${f.size} B)`).join(', ') : 'sin archivos'}</div>`).join('')
      : '<div class="app">Sin aplicaciones (en blanco)</div>';
    const opts = devs.map((d) => `<option value="${esc(d.id)}" ${t.placedOn === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
    return `<div class="tj" data-card="${esc(t.id)}"><div class="cab"><b>${esc(t.name)}</b><span class="sub">UID ${esc(t.uid)}${t.randomUid ? ' (aleatorio activado)' : ''} · clave PICC ${esc(t.piccKeyType)}</span>
      ${t.placedOn ? `<span class="badge">Sobre el lector de "${esc(t.placedOnName ?? '?')}"</span>` : ''}</div>
      <div class="acciones" style="margin-top:6px"><select>${opts || '<option value="">(sin dispositivos)</option>'}</select>
      <button data-tj="place" ${devs.length ? '' : 'disabled'}>Colocar en el lector</button>
      <button data-tj="remove" ${t.placedOn ? '' : 'disabled'}>Retirar</button>
      <button data-tj="reset">Dejar en blanco</button><button class="peligro" data-tj="del">Eliminar</button></div>${apps}</div>`;
  }).join('') || '<div class="sub" style="margin-top:8px">No hay tarjetas virtuales.</div>';
}
$('#tj-nueva').addEventListener('click', () => {
  api('POST', '/api/cards', { name: $('#tj-nombre').value }).then(() => ($('#tj-nombre').value = '')).catch((e) => toast(e.message));
});
tjLista.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tj]');
  if (!b) return;
  const box = b.closest('[data-card]');
  const id = box.dataset.card;
  const t = tarjetas.find((x) => x.id === id);
  const fail = (er) => toast(er.message);
  if (b.dataset.tj === 'place') api('POST', `/api/cards/${id}/place`, { deviceId: box.querySelector('select').value }).catch(fail);
  else if (b.dataset.tj === 'remove') api('POST', `/api/cards/${id}/remove`).catch(fail);
  else if (b.dataset.tj === 'reset') {
    if (confirm('¿Dejar la tarjeta en blanco? Se borran aplicaciones y claves.')) api('POST', `/api/cards/${id}/reset`).catch(fail);
  } else if (b.dataset.tj === 'del' && confirm(`¿Eliminar la tarjeta "${t?.name}"?`)) api('DELETE', `/api/cards/${id}`).catch(fail);
});
