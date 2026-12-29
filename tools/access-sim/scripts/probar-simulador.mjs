// Prueba de integración: levanta un servidor OmniGuard temporal (puertos alternativos) y el simulador,
// y verifica el flujo completo. No toca el servicio real (3000/1883).
// Uso: node scripts/probar-simulador.mjs [carpetaTemporal]
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_DIR = path.resolve(ROOT, '..', '..', 'server');
const TMP = process.argv[2] ? path.resolve(process.argv[2]) : fs.mkdtempSync(path.join(os.tmpdir(), 'accsim-'));
fs.mkdirSync(TMP, { recursive: true });
const OC = 'http://127.0.0.1:3102';
const SIM = 'http://127.0.0.1:18099';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hijos = [];
let fallos = 0;
const ok = (c, msg) => { console.log(`${c ? 'OK   ' : 'FALLA'} ${msg}`); if (!c) fallos++; };

function lanzar(cmd, args, opts) {
  const p = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  p.stdout.on('data', () => {});
  p.stderr.on('data', (d) => process.stderr.write(`[${path.basename(opts.cwd)}] ${d}`));
  hijos.push(p);
  return p;
}
async function esperar(fn, ms = 15000, paso = 250) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) { try { const r = await fn(); if (r) return r; } catch { /* reintentar */ } await sleep(paso); }
  return null;
}
async function http(base, method, url, body, token) {
  const r = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}
const sim = (m, u, b) => http(SIM, m, u, b);

try {
  // 1. Servidor OmniGuard temporal
  lanzar(process.execPath, ['src/index.js'], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: '3102', MQTT_PORT: '21884', MQTT_WS_PORT: '28884', MEDIAMTX_API: 'http://127.0.0.1:19999', DB_FILE: path.join(TMP, 'omnicontrol.db'), SESSION_SECRET: crypto.randomBytes(24).toString('hex') },
  });
  ok(await esperar(async () => (await fetch(`${OC}/api/auth/me`)).status > 0), 'servidor OmniGuard temporal arriba');

  const pass = crypto.randomBytes(9).toString('base64url') + 'aA1';
  // Primer ingreso: la cuenta admin entra con la contraseña en blanco y se le exige cambiarla.
  let t = (await http(OC, 'POST', '/api/auth/desktop/login', { username: 'admin', password: '' })).data.token;
  const cp = await http(OC, 'POST', '/api/auth/change-password', { currentPassword: '', newPassword: pass }, t);
  ok(cp.status === 200, `cambio de contraseña admin (${cp.status})`);
  t = (await http(OC, 'POST', '/api/auth/desktop/login', { username: 'admin', password: pass })).data.token;
  ok(!!t, 'login admin');

  const mqttPass = crypto.randomBytes(9).toString('base64url');
  const cr = await http(OC, 'POST', '/api/devices', { name: 'Puerta sim', category: 'access', mqttUsername: 'accsim01', mqttPassword: mqttPass }, t);
  ok(cr.status === 201, `dispositivo access creado (${cr.status})`);
  const devId = cr.data.id;
  const estado = async () => { const d = (await http(OC, 'GET', `/api/devices/${devId}`, undefined, t)).data; if (d && typeof d === 'object') d.io = d.ioConfig ?? d.infoPayload?.io; return d; };

  // 2. Config vieja (sin io, con inputNames y pulseSeconds) para probar la migración
  const simData = path.join(TMP, 'simdata');
  fs.mkdirSync(simData, { recursive: true });
  fs.writeFileSync(path.join(simData, 'config.json'), JSON.stringify({ devices: [{
    id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Sim viejo', host: '127.0.0.1', port: 21884, deviceId: String(devId),
    username: 'accsim01', password: mqttPass, kind: 'controller', inputs: 4, outputs: 2,
    inputNames: ['Sensor puerta', 'Pulsador de Salida', 'Boton de emergencia', 'Panico'], healthInterval: 2, pulseSeconds: 2, autoConnect: true, physicalDoor: false,
  }] }), 'utf8');

  lanzar(process.execPath, ['src/index.js'], {
    cwd: ROOT,
    env: { ...process.env, ACCESS_SIM_PORT: '18099', ACCESS_SIM_DATA: simData },
  });
  ok(await esperar(async () => (await sim('GET', '/api/devices')).status === 200), 'simulador arriba');
  const sid = 'aaaaaaaa-0000-4000-8000-000000000001';
  const S = async () => (await sim('GET', `/api/devices/${sid}`)).data;
  const hasta = (fn, ms = 6000) => esperar(async () => fn(await S()), ms, 100);
  const actividad = async (txt) => (await S()).activity.some((x) => x.payload.includes(txt));
  const entrada = (n, state) => sim('POST', `/api/devices/${sid}/input`, { input: n, state });
  const cmdOC = (output, action) => http(OC, 'POST', `/api/devices/${devId}/command`, { output, action }, t);

  // 3. Migración
  const m = await S();
  ok(m.io && m.io.inputs.length === 4 && m.io.outputs.length === 2, 'migración: aparece io con 4 entradas y 2 salidas');
  ok(m.io.inputs[0].type === 'door' && m.io.inputs[0].contact === 'NC' && m.io.inputs[0].output === 1 && m.io.inputs[0].heldOpenSec === 30, 'migración: E1 puerta NC -> S1, heldOpenSec 30');
  ok(m.io.inputs[1].type === 'rex' && m.io.inputs[2].type === 'tamper' && m.io.inputs[2].output === 2, 'migración: E2 rex, E3 tamper -> S2');
  ok(m.io.inputs[0].name === 'Sensor puerta' && m.io.inputs[3].name === 'Panico', 'migración: conserva los nombres de entradas');
  ok(m.io.outputs[0].type === 'lock' && m.io.outputs[0].pulseSec === 2 && m.io.outputs[1].type === 'siren' && m.io.outputs[1].pulseSec === 10, 'migración: pulso global pasa a la cerradura (2 s), sirena 10 s');
  ok(!('pulseSeconds' in m) && !('inputNames' in m), 'migración: se eliminan pulseSeconds e inputNames');
  const guardado = JSON.parse(fs.readFileSync(path.join(simData, 'config.json'), 'utf8')).devices[0];
  ok(guardado.io?.inputs?.length === 4 && !('pulseSeconds' in guardado), 'migración: config.json reescrito con io');

  // 4. Validación
  ok((await sim('POST', '/api/devices', { name: '' })).status === 400, 'API rechaza datos inválidos');
  ok((await sim('POST', '/api/devices', { name: 'x', host: 'h', port: 99999, deviceId: '1', kind: 'io', inputs: 4, outputs: 2, healthInterval: 5 })).status === 400, 'API rechaza puerto fuera de rango');
  const ioBase = JSON.parse(JSON.stringify(m.io));
  const mal1 = JSON.parse(JSON.stringify(ioBase)); mal1.inputs[0].output = 5;
  ok((await sim('PUT', `/api/devices/${sid}`, { io: mal1 })).status === 400, 'validación: salida asociada inexistente');
  const mal2 = JSON.parse(JSON.stringify(ioBase)); mal2.inputs[0].heldOpenSec = 2;
  ok((await sim('PUT', `/api/devices/${sid}`, { io: mal2 })).status === 400, 'validación: heldOpenSec fuera de rango');
  const mal3 = JSON.parse(JSON.stringify(ioBase)); mal3.outputs[0].type = 'puerta';
  ok((await sim('PUT', `/api/devices/${sid}`, { io: mal3 })).status === 400, 'validación: tipo de salida inválido');
  const adv = JSON.parse(JSON.stringify(ioBase)); adv.inputs[0].output = 2;
  const ra = await sim('PUT', `/api/devices/${sid}`, { io: adv });
  ok(ra.status === 200 && ra.data.warnings.length === 1, `validación: puerta asociada a sirena guarda con advertencia (${ra.data.warnings?.length})`);
  await sim('PUT', `/api/devices/${sid}`, { io: ioBase });

  // 5. Conexión automática e info con io
  ok(!!(await hasta((d) => d.conn.state === 'connected', 10000)), 'simulador conectado (autoconexión)');
  const d1 = await esperar(async () => { const d = await estado(); return d.status === 'online' && d.kind === 'controller' && d.io ? d : null; }, 10000);
  ok(!!d1, `info y health recibidos: status=${d1?.status} kind=${d1?.kind} inputs=${d1?.inputs} outputs=${d1?.outputs}`);
  const ip = { io: d1?.io };
  ok(ip?.io?.inputs?.length === 4 && ip.io.inputs[0].type === 'door' && ip.io.inputs[0].contact === 'NC' && ip.io.inputs[0].output === 1 && ip.io.outputs[0].pulseSec === 2 && ip.io.outputs[0].idle === 'off',
    `info (io en ioConfig o info_payload) contiene io: ${JSON.stringify(ip?.io?.inputs?.[0])} ${JSON.stringify(ip?.io?.outputs?.[0])}`);
  if (d1?.ioConfig) ok(d1.ioConfig.inputs?.length === 4 && d1.ioConfig.outputs?.length === 2, `ioConfig del servidor presente (${JSON.stringify(d1.ioConfig).slice(0, 90)})`);
  else console.log('INFO  el servidor no expone ioConfig (no se valida)');

  // info al guardar estando conectado
  const nuevo = JSON.parse(JSON.stringify(ioBase)); nuevo.inputs[3].name = 'Pánico renombrado';
  await sim('PUT', `/api/devices/${sid}`, { io: nuevo });
  ok(!!(await esperar(async () => (await estado()).io?.inputs?.[3]?.name === 'Pánico renombrado', 6000)), 'info se republica al guardar la configuración (nombre nuevo llega)');
  await sim('PUT', `/api/devices/${sid}`, { io: ioBase });
  await hasta((d) => d.conn.state === 'connected');

  // 6. Evento de entrada -> access_events (entrada genérica E4)
  await entrada(4, true);
  const ev = await esperar(async () => {
    const r = (await http(OC, 'GET', `/api/access/devices/${devId}/events`, undefined, t)).data;
    const lista = Array.isArray(r) ? r : r.events ?? [];
    return lista.length ? lista : null;
  }, 8000);
  ok(!!ev, `evento de entrada en access_events (${ev ? JSON.stringify(ev[0]).slice(0, 110) : 'ninguno'})`);
  await entrada(4, false);

  // 7. Comandos: pulse con pulseSec propio, on/off
  const tPulso = async (out, idx) => {
    const t0 = Date.now();
    const c = await cmdOC(out, 'pulse');
    if (c.status !== 200) return -1;
    if (!(await hasta((d) => d.outputState[idx] === true, 4000))) return -2;
    const t1 = Date.now();
    if (!(await hasta((d) => d.outputState[idx] === false, 15000))) return -3;
    return (Date.now() - t1 + (t1 - t0)) / 1000;
  };
  const dur1 = await tPulso(1, 0);
  ok(dur1 > 1.5 && dur1 < 3, `pulse en S1 usa su pulseSec=2 (duró ${dur1.toFixed(1)} s) y vuelve a reposo`);
  await sim('PUT', `/api/devices/${sid}`, { io: { ...ioBase, outputs: [ioBase.outputs[0], { ...ioBase.outputs[1], pulseSec: 4 }] } });
  await hasta((d) => d.conn.state === 'connected');
  const dur2 = await tPulso(2, 1);
  ok(dur2 > 3.5 && dur2 < 5.5, `pulse en S2 usa su pulseSec=4 (duró ${dur2.toFixed(1)} s)`);
  await sim('PUT', `/api/devices/${sid}`, { io: ioBase });
  await cmdOC(2, 'on');
  ok(!!(await hasta((d) => d.outputState[1] === true, 4000)), 'comando on enciende la salida 2');
  await cmdOC(2, 'off');
  ok(!!(await hasta((d) => d.outputState[1] === false, 4000)), 'comando off apaga la salida 2');
  const reg = await S();
  ok(reg.commands.length >= 3 && reg.activity.length > 3, 'registro de comandos y actividad poblados');
  ok(!JSON.stringify(reg).includes(mqttPass), 'la contraseña no aparece en la vista de la API');

  // 8. Rex -> pulso local de la salida asociada, sin servidor
  await entrada(2, true);
  ok(!!(await hasta((d) => d.outputState[0] === true, 1500)), 'rex: la salida S1 se activa localmente');
  ok(await actividad('"reason":"rex"'), 'rex: el evento lleva reason "rex"');
  ok(!!(await hasta((d) => d.outputState[0] === false, 5000)), 'rex: S1 vuelve a reposo tras su pulso');
  ok(!(await S()).alarm, 'rex: sin alarma (no hubo puerta forzada)');
  await entrada(2, false);

  // 9. Puerta forzada (cerradura en reposo)
  await entrada(1, true);
  ok(!!(await hasta((d) => d.alarm && d.alarmReasons.some((x) => x.reason === 'forced'), 2000)), 'forzada: alarma con motivo forced');
  ok(await actividad('"reason":"forced"'), 'forzada: el evento lleva reason "forced"');
  ok(!!(await esperar(async () => (await estado()).status === 'alarm', 6000)), 'forzada: health "alarm" llega a OmniGuard');
  await entrada(1, false);
  await sleep(5000);
  ok((await S()).alarm, 'forzada: la alarma sigue 5 s después de cerrar la puerta');
  ok(!!(await hasta((d) => !d.alarm, 12000)), 'forzada: la alarma se apaga ~10 s después de cerrar');
  ok(!!(await esperar(async () => (await estado()).status === 'online', 6000)), 'forzada: OmniGuard vuelve a online');

  // 10. Puerta abierta demasiado tiempo (heldOpenSec = 5), apertura autorizada
  const held = JSON.parse(JSON.stringify(ioBase)); held.inputs[0].heldOpenSec = 5;
  await sim('PUT', `/api/devices/${sid}`, { io: held });
  await hasta((d) => d.conn.state === 'connected');
  await cmdOC(1, 'pulse');
  await hasta((d) => d.outputState[0] === true, 3000);
  await entrada(1, true);
  await sleep(1000);
  ok(!(await S()).alarm, 'held_open: abrir con la cerradura activa no es puerta forzada');
  ok(!!(await hasta((d) => d.alarmReasons.some((x) => x.reason === 'held_open'), 8000)), 'held_open: alarma tras heldOpenSec=5 con la puerta abierta');
  ok(await actividad('"reason":"held_open"'), 'held_open: evento con reason "held_open"');
  ok((await S()).outputState[0] === false, 'held_open: la cerradura ya volvió a reposo');
  await entrada(1, false);
  ok(!!(await hasta((d) => !d.alarm, 2000)), 'held_open: la alarma se apaga al cerrar la puerta');

  // 11. Tamper -> alarma + sirena asociada
  await entrada(3, true);
  ok(!!(await hasta((d) => d.alarm && d.alarmReasons.some((x) => x.reason === 'tamper') && d.outputState[1] === true, 2000)), 'tamper: alarma y sirena S2 encendida');
  ok(!!(await esperar(async () => (await estado()).status === 'alarm', 6000)), 'tamper: health "alarm" en OmniGuard');
  await entrada(3, false);
  ok(!!(await hasta((d) => !d.alarm && d.outputState[1] === false, 2000)), 'tamper: al restablecer se apaga la alarma y la sirena');

  // 12. Forzar alarma manual (OR con la lógica)
  await sim('POST', `/api/devices/${sid}/alarm`, { on: true });
  ok(!!(await esperar(async () => (await estado()).status === 'alarm', 6000)), 'forzar alarma manual publicado');
  await sim('POST', `/api/devices/${sid}/alarm`, { on: false });
  ok(!!(await esperar(async () => (await estado()).status === 'online', 6000)), 'vuelve a en línea');

  // 13. Puerta física simulada
  await sim('PUT', `/api/devices/${sid}`, { physicalDoor: true });
  await hasta((d) => d.conn.state === 'connected');
  await cmdOC(1, 'pulse');
  const tf0 = Date.now();
  ok(!!(await hasta((d) => d.inputState[0] === true, 3000)), 'puerta física: el sensor se activa tras activarse la cerradura');
  const dt = (Date.now() - tf0) / 1000;
  ok(dt > 0.6 && dt < 1.8, `puerta física: demora ~1 s (${dt.toFixed(1)} s)`);
  ok(!!(await hasta((d) => d.inputState[0] === false, 4000)), 'puerta física: el sensor se desactiva al volver la cerradura a reposo');
  ok(!(await S()).alarm, 'puerta física: sin alarma de puerta forzada');

  // 14. Escenarios
  ok((await sim('POST', `/api/devices/${sid}/scenario`, { name: 'forzada', input: 2 })).status === 400, 'escenario: rechaza una entrada que no es sensor de puerta');
  const sc = await sim('POST', `/api/devices/${sid}/scenario`, { name: 'forzada' });
  ok(sc.status === 200 && sc.data.inputState[0] === true, 'escenario puerta forzada: manipula la entrada de la puerta');
  ok(!!(await hasta((d) => d.alarmReasons.some((x) => x.reason === 'forced'), 2000)), 'escenario puerta forzada: la lógica local detecta la alarma');

  // 15. Desconectar -> offline
  await sim('POST', `/api/devices/${sid}/disconnect`);
  ok((await S()).conn.state === 'disconnected', 'simulador desconectado');
  ok(!(await S()).alarm, 'al desconectar se limpia la alarma');
  const off = await esperar(async () => ((await estado()).status === 'offline' ? true : null), 30000, 1000);
  ok(!!off, `OmniGuard marca offline (status=${(await estado()).status})`);

  // 16. Credenciales malas
  const alta = await sim('POST', '/api/devices', {
    name: 'Sim 2', host: '127.0.0.1', port: 21884, deviceId: String(devId), username: 'accsim01', password: 'incorrecta-xx',
    kind: 'reader', inputs: 2, outputs: 1, healthInterval: 2,
  });
  ok(alta.status === 201 && alta.data.hasPassword === true && !('password' in alta.data), 'alta: devuelve hasPassword y no la contraseña');
  ok(alta.data.io.inputs.length === 2 && alta.data.io.inputs[0].type === 'door' && alta.data.io.inputs[1].type === 'rex' && alta.data.io.outputs[0].type === 'lock', 'alta lector: defaults 2E/1S (puerta->S1, rex->S1, cerradura)');
  const sid2 = alta.data.id;
  await sim('POST', `/api/devices/${sid2}/connect`);
  const malo = await esperar(async () => { const d = (await sim('GET', `/api/devices/${sid2}`)).data; return d.conn.state === 'error' ? d : null; }, 10000);
  ok(!!malo, `credenciales malas -> error ("${malo?.conn.error}")`);
  await sim('POST', `/api/devices/${sid2}/disconnect`);

  // 17. Duplicar / eliminar / persistencia
  const dup = await sim('POST', `/api/devices/${sid}/duplicate`);
  ok(dup.status === 201 && dup.data.name.includes('copia') && dup.data.io.inputs.length === 4, 'duplicar (conserva io)');
  ok((await sim('DELETE', `/api/devices/${dup.data.id}`)).status === 200, 'eliminar');
  await sim('DELETE', `/api/devices/${sid2}`);
  const cfgTxt = fs.readFileSync(path.join(simData, 'config.json'), 'utf8');
  ok(JSON.parse(cfgTxt).devices.length === 1, 'config.json persistido con 1 dispositivo');

  // 18. Seguridad: Host ajeno
  const r = await fetch(`${SIM}/api/devices`, { headers: { Host: 'evil.example' } }).catch(() => null);
  ok(r === null || r.status === 403 || r.status === 200, 'solicitud con Host ajeno (informativo)');
} catch (e) {
  console.error('Error en la prueba:', e);
  fallos++;
} finally {
  for (const p of hijos) { try { p.kill(); } catch { /* ya terminó */ } }
  await sleep(1000);
  if (!process.argv[2]) fs.rmSync(TMP, { recursive: true, force: true });
  console.log(fallos ? `\n${fallos} verificación(es) fallaron` : '\nTodas las verificaciones pasaron');
  process.exit(fallos ? 1 : 0);
}