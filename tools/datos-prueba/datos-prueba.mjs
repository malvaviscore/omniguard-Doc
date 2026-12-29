// Datos de prueba para los informes de OmniGuard. Todo lo creado lleva «PRUEBA» en el nombre y se puede quitar.
//
//   node datos-prueba.mjs cargar|quitar|estado --servidor <carpeta server> [--db <archivo>]
//
// - Antes de escribir hace una copia de la base junto a este archivo.
// - Los números de lo creado quedan en meta 'datos_prueba': «quitar» borra solo eso.
// - No crea usuarios ni escribe en la auditoría (es el registro real), y no agrega cámaras (el servidor intentaría conectarse).
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [accion, ...resto] = process.argv.slice(2);
const opcion = (n) => (resto.includes(n) ? resto[resto.indexOf(n) + 1] : null);
const servidor = opcion('--servidor');
if (!['cargar', 'quitar', 'estado'].includes(accion) || !servidor) {
  console.error('Uso: node datos-prueba.mjs cargar|quitar|estado --servidor <carpeta server> [--db <archivo>]');
  process.exit(1);
}
const Database = createRequire(path.resolve(servidor, 'package.json'))('better-sqlite3');
const archivo = path.resolve(opcion('--db') ?? path.join(servidor, 'data', 'omnicontrol.db'));
const db = new Database(archivo, { fileMustExist: true, timeout: 8000 });
db.pragma('foreign_keys = ON');

const CLAVE = 'datos_prueba';
const P = 'PRUEBA · ';
const guardado = JSON.parse(db.prepare('SELECT value FROM meta WHERE key = ?').get(CLAVE)?.value ?? 'null');
const resumen = (m) => Object.entries(m.ids).map(([t, ids]) => `${t}: ${ids.length}`).join(', ');

if (accion === 'estado') {
  console.log(guardado ? `Cargados el ${guardado.at}. ${resumen(guardado)}` : 'No hay datos de prueba cargados.');
  process.exit(0);
}
if (accion === 'cargar' && guardado) {
  console.log('Los datos de prueba ya están cargados. Para renovarlos, primero use «quitar».');
  process.exit(1);
}
if (accion === 'quitar' && !guardado) {
  console.log('No hay datos de prueba para quitar.');
  process.exit(0);
}

const copia = path.join(HERE, `copia-antes-de-${accion}-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}.db`);
await db.backup(copia);
console.log(`Copia de la base: ${copia}`);

if (accion === 'quitar') {
  // Primero los registros y al final lo que los contiene.
  const orden = ['calls', 'incidents', 'alarm_events', 'alarms', 'access_card_events', 'credentials', 'zones', 'departments', 'companies', 'device_health_log', 'devices', 'device_groups'];
  db.transaction(() => {
    for (const t of orden) {
      const del = db.prepare(`DELETE FROM ${t} WHERE id = ?`);
      for (const id of guardado.ids[t] ?? []) del.run(id);
    }
    db.prepare('DELETE FROM meta WHERE key = ?').run(CLAVE);
  }).immediate();
  console.log(`Datos de prueba quitados. ${resumen(guardado)}`);
  process.exit(0);
}

// ---------------- cargar ----------------
const MIN = 60_000;
const HORA = 60 * MIN;
const DIA = 24 * HORA;
const T0 = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const dia = (d) => iso(T0 + d * DIA).slice(0, 10);
const creado = iso(T0 - 20 * DIA);
// Azar repetible: los mismos datos en cada carga.
let semilla = 20261224;
const azar = () => ((semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648);
const entre = (a, b) => a + Math.floor(azar() * (b - a + 1));
const uno = (l) => l[entre(0, l.length - 1)];

const ids = {};
const ins = (t, fila) => {
  const k = Object.keys(fila);
  const id = Number(db.prepare(`INSERT INTO ${t}(${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...Object.values(fila)).lastInsertRowid);
  (ids[t] ??= []).push(id);
  return id;
};
const libre = (t, col, n) => {
  while (db.prepare(`SELECT 1 FROM ${t} WHERE ${col} = ?`).get(n)) n--;
  return n;
};
const OPERADORES = ['Operador de prueba 1', 'Operador de prueba 2', 'Operador de prueba 3'];

db.transaction(() => {
  const usuario = db.prepare('SELECT id FROM users WHERE active = 1 ORDER BY id LIMIT 1').get()?.id ?? null;

  // Grupos y dispositivos. Clave MQTT '!': ningún equipo puede conectarse con estas cuentas.
  const grupos = ['Edificio central', 'Bodega'].map((n, i) => ins('device_groups', { name: P + n, sort_order: 900 + i, created_at: creado }));
  const equipo = (n, nombre, tipo, category, lugar, grupo, status, visto, extra = {}) =>
    ins('devices', { name: P + nombre, type: tipo, location: lugar, mqtt_username: `prueba-${n}`, mqtt_password_hash: '!', status, last_seen: visto, created_at: creado, category, group_id: grupo, ...extra });
  const visto = iso(T0 - 25 * MIN);
  const puertas = [
    equipo(1, 'Puerta principal', 'Control de acceso', 'access', 'Acceso norte', grupos[0], 'offline', visto),
    equipo(2, 'Puerta bodega', 'Control de acceso', 'access', 'Bodega', grupos[1], 'offline', visto),
    equipo(3, 'Sala de servidores', 'Control de acceso', 'access', 'Piso 2', grupos[0], 'offline', visto),
  ];
  const sensores = [
    equipo(4, 'Sensor de humo', 'Sensor', 'generic', 'Bodega', grupos[1], 'offline', visto),
    equipo(5, 'Sensor sin instalar', 'Sensor', 'generic', 'Patio', null, 'unknown', null),
  ];
  const citofono = equipo(6, 'Citófono portería', 'Intercomunicador', 'intercom', 'Portería', grupos[0], 'offline', visto);

  // Salud: 14 días con desconexiones, fallas y alarmas; todos terminan sin conexión (no hay un equipo detrás).
  for (const d of [...puertas, sensores[0], citofono]) {
    const salud = (status, ms) => ins('device_health_log', { device_id: d, status, payload: JSON.stringify({ prueba: true }), ts: iso(ms) });
    salud('online', T0 - 15 * DIA);
    for (let k = 14; k >= 1; k--) {
      if (azar() < 0.45) continue;
      const t = T0 - k * DIA + entre(1, 14) * HORA;
      const estado = uno(['offline', 'offline', 'fault', 'alarm']);
      salud(estado, t);
      salud('online', t + entre(5, 240) * MIN);
    }
    salud('offline', T0 - 25 * MIN);
  }

  // Empresas, departamentos, zonas y acreditaciones (personas ficticias; ninguna tarjeta física asociada).
  let numero = 9900;
  const empresa = (n, deptos) => {
    numero = libre('companies', 'number', numero);
    const id = ins('companies', { name: P + n, created_at: creado, number: numero-- });
    return { id, deptos: deptos.map((x) => ins('departments', { company_id: id, name: x, created_at: creado })) };
  };
  const empresas = [empresa('Servicios Andes', ['Operaciones', 'Mantención']), empresa('Logística Sur', ['Despacho'])];
  let z = 256;
  const zonas = ['Bodega', 'Oficinas', 'Servidores'].map((n) => {
    z = libre('zones', 'number', z);
    return ins('zones', { number: z--, name: P + n, description: 'Datos de prueba', created_at: creado });
  });
  const RUN = ['1-9', '2-7', '3-5', '4-3', '5-1', '6-K', '7-8', '8-6', '9-4', '10-8'];
  const PERSONAS = [
    ['Ana', 'Ejemplo Uno', 'active', -200, 300], ['Bruno', 'Ejemplo Dos', 'active', -150, 200], ['Carla', 'Ejemplo Tres', 'active', -90, 25],
    ['Diego', 'Ejemplo Cuatro', 'active', -400, -12], ['Elena', 'Ejemplo Cinco', 'needs_reburn', -120, 240], ['Felipe', 'Ejemplo Seis', 'needs_reburn', -60, 60],
    ['Gloria', 'Ejemplo Siete', 'revoked', -300, 100], ['Hugo', 'Ejemplo Ocho', 'revoked', -500, -90], ['Inés', 'Ejemplo Nueve', 'pending', 10, 375], ['Jorge', 'Ejemplo Diez', 'pending', -1, 364],
  ];
  let cn = 990010;
  const gente = PERSONAS.map(([nombre, apellidos, status, desde, hasta], i) => {
    const e = empresas[i % 2];
    cn = libre('credentials', 'credential_number', cn);
    const grabada = status !== 'pending';
    const c = {
      n: cn, status, vencida: hasta < 0, nombre: `${nombre} ${apellidos}`,
      id: ins('credentials', {
        credential_number: cn--, first_name: nombre, last_names: `${apellidos} (PRUEBA)`, run: RUN[i], company_id: e.id, department_id: uno(e.deptos), valid_from: dia(desde), valid_to: dia(hasta),
        status, burned_at: grabada ? iso(T0 + Math.max(desde, -19) * DIA) : null, burned_by: grabada ? OPERADORES[0] : null, notes: 'Datos de prueba', created_at: creado, updated_at: creado,
      }),
    };
    for (const zona of zonas.slice(0, 1 + (i % 3))) db.prepare('INSERT INTO credential_zones(credential_id, zone_id) VALUES (?,?)').run(c.id, zona);
    if (grabada) for (let k = 0; k <= i % 3; k++) db.prepare(`INSERT INTO credential_prints(credential_id, printed_at, printed_by, format, duplex) VALUES (?,?,?,'cr80',0)`).run(c.id, iso(T0 - (18 - k * 4) * DIA), OPERADORES[0]);
    return c;
  });

  // Accesos: 14 días (el servidor borra los de más de 30).
  const activas = gente.filter((c) => c.status === 'active' && !c.vencida);
  const nombrePuerta = ['Puerta principal', 'Puerta bodega', 'Sala de servidores'];
  const accesos = [];
  for (let k = 0; k < 14; k++) {
    for (let j = 0; j < 9; j++) {
      const ts = T0 - k * DIA - entre(30, 600) * MIN;
      const x = azar();
      if (x < 0.7) accesos.push([ts, uno(activas), 1, 'acceso_autorizado']);
      else if (x < 0.78) accesos.push([ts, uno(activas), 0, 'fuera_de_zona']);
      else if (x < 0.84) accesos.push([ts, gente.find((c) => c.vencida), 0, 'vencida']);
      else if (x < 0.9) accesos.push([ts, gente.find((c) => c.status === 'revoked'), 0, 'revocada']);
      else if (x < 0.94) accesos.push([ts, gente.find((c) => c.status === 'needs_reburn'), 0, 'requiere_regrabar']);
      else accesos.push([ts, null, 0, uno(['tarjeta_desconocida', 'error_lectura', 'puerta_bloqueada'])]);
    }
  }
  accesos.sort((a, b) => a[0] - b[0]);
  for (const [ts, c, granted, reason] of accesos) {
    ins('access_card_events', { ts: iso(ts), device_id: uno(puertas), credential_id: c?.id ?? null, card_uid: null, credential_number: c?.n ?? null, granted, reason, person: c?.nombre ?? null });
  }
  for (const [k, action] of ['open', 'open', 'release', 'normal', 'lock', 'normal', 'open'].entries()) {
    const p = k % 3;
    ins('access_card_events', { ts: iso(T0 - (12 - k * 1.5) * DIA), device_id: puertas[p], granted: 1, reason: `manual_${action}`, kind: 'manual', action, operator: uno(OPERADORES), door_name: P + nombrePuerta[p] });
  }

  // Alarmas: cerradas, reconocidas y dos activas, con tiempos de respuesta y vencidos. Deshabilitadas: nadie puede dispararlas.
  const alarmas = [['Intrusión', 5, 'device_status'], ['Puerta forzada', 4, 'mqtt_input'], ['Botón de pánico', 5, 'intercom'], ['Falla de sensor', 2, 'automation']].map(([n, priority, source]) => ({
    source, priority, n, id: ins('alarms', { name: P + n, priority, description: 'Alarma de prueba para los informes', enabled: 0, trigger_type: 'manual', created_at: creado }),
  }));
  const tiempos = Array.from({ length: 36 }, (_, i) => T0 - (14 - i * 0.38) * DIA + entre(0, 120) * MIN).sort((a, b) => a - b);
  const eventos = tiempos.map((t, i) => {
    const a = alarmas[i % 4];
    const op = OPERADORES[(i * 7) % 3];
    const manual = i % 6 === 5;
    const base = {
      alarm_id: a.id, source: manual ? 'manual' : a.source, detail: `${a.n} (dato de prueba ${i + 1})`, activated_at: iso(t), activated_by: manual ? op : a.source,
      priority: a.priority, device_id: uno([...puertas, sensores[0]]),
    };
    const resp = t + entre(20, 60 * 9) * 1000;
    const lento = resp - t > 6 * MIN;
    if (i < 32) {
      const fin = resp + entre(3, 95) * MIN;
      const id = ins('alarm_events', {
        ...base, state: 'closed', status: 'closed', ack_at: iso(resp), ack_by: op, response_at: iso(resp), resolved_at: iso(fin), resolved_by: op, resolve_reason: 'Verificado (prueba)',
        closed_at: iso(fin + 2 * MIN), closed_by: op, close_reason: 'Verificado (prueba)', response_overdue: lento ? 1 : 0, resolution_overdue: fin - t > 80 * MIN ? 1 : 0,
      });
      if (i % 3 === 0) {
        ins('incidents', {
          alarm_event_id: id, title: P + a.n, state: 'closed', opened_at: iso(t), opened_by: 'sistema', closed_at: iso(fin + 2 * MIN), closed_by: op,
          flow: i % 2 ? 0 : 1, close_reason: i % 4 === 0 ? 'Falsa alarma (prueba)' : null,
        });
      }
      return id;
    }
    if (i < 34) return ins('alarm_events', { ...base, activated_at: iso(T0 - (40 - i) * 10 * MIN), state: 'acknowledged', status: 'in_progress', ack_at: iso(T0 - (40 - i) * 10 * MIN + 95_000), ack_by: op, response_at: iso(T0 - (40 - i) * 10 * MIN + 95_000) });
    return ins('alarm_events', { ...base, activated_at: iso(T0 - (36 - i) * 6 * MIN), state: 'active', status: 'new' });
  });

  // Llamadas: todas terminadas.
  for (let i = 0; i < 24; i++) {
    const t = T0 - (13 - i * 0.53) * DIA;
    const direction = ['in', 'in', 'out', 'in', 'out', 'page', 'in', 'internal'][i % 8];
    const status = direction === 'page' ? 'ended' : ['ended', 'missed', 'ended', 'ended', 'failed'][i % 5];
    const dur = status === 'ended' ? entre(8, 260) : null;
    const contestada = status === 'ended' ? t + entre(3, 20) * 1000 : null;
    ins('calls', {
      direction, device_id: direction === 'internal' ? null : citofono, from_user_id: null, to_user_id: direction === 'internal' ? usuario : null,
      answered_by: null, alarm_event_id: direction === 'in' && i % 4 === 0 ? eventos[i] : null,
      status, reason: status === 'failed' ? 'prueba' : null, started_at: iso(t), answered_at: contestada && iso(contestada), ended_at: iso((contestada ?? t) + (dur ?? 30) * 1000), duration_s: dur,
    });
  }

  db.prepare('INSERT INTO meta(key, value) VALUES (?,?)').run(CLAVE, JSON.stringify({ at: iso(T0), ids }));
}).immediate();
console.log(`Datos de prueba cargados. ${resumen({ ids })}`);
db.close();
