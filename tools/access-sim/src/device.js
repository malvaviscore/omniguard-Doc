// Dispositivo simulado: conexión MQTT, estado de E/S, escenarios y registros.
import mqtt from 'mqtt';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { advertencias } from './config.js';
import { VirtualDesfireCard } from './desfire-card.js';

const MAX_LOG = 50;
const MAX_CMDS = 15;
const hora = () => new Date().toTimeString().slice(0, 8);
const rnd = (min, max) => Math.round((min + Math.random() * (max - min)) * 10) / 10;

export class SimDevice extends EventEmitter {
  constructor(cfg) {
    super();
    this.cfg = cfg;
    this.client = null;
    this.state = 'disconnected'; // disconnected | connecting | connected | error
    this.error = '';
    this.manual = false; // interruptor "Forzar alarma"
    this.motivos = new Map(); // alarmas por lógica local: clave -> { reason, input }
    this.alarmaPrev = false;
    this.activity = [];
    this.commands = [];
    this.timers = new Set();
    this.healthTimer = null;
    this.t0 = Date.now();
    this.pulseTimers = new Map(); // salida -> timer
    this.pressTimers = new Map(); // entrada -> timer
    this.scenarioTimers = [];
    this.localTimers = new Map(); // temporizadores de la lógica local (clave -> timer)
    this.refsSalida = new Map(); // salida -> Set de entradas tamper/alarm que la mantienen activa
    this.mantenidas = new Set(); // puertas que un escenario mantiene abiertas
    this.scenario = '';
    this.card = null; // tarjeta virtual DESFire colocada sobre el lector (VirtualDesfireCard)
    this.nfcWait = null; // detección pendiente: { sid, seq, timer }
    this.tempCard = null; // tarjeta desconocida temporal ("Simular acceso denegado")
    this.resetIO();
  }

  /** Alarma efectiva = forzada a mano OR lógica local. */
  get alarm() {
    return this.manual || this.motivos.size > 0;
  }

  get base() {
    return `omnicontrol/devices/${this.cfg.deviceId}`;
  }

  resetIO() {
    this.inputState = Array(this.cfg.inputs).fill(false);
    this.outputState = this.cfg.io.outputs.map((o) => o.idle === 'on');
  }

  idleOn(n) {
    return this.cfg.io.outputs[n - 1]?.idle === 'on';
  }

  /** Una salida está "activa" cuando su nivel difiere del reposo. */
  salidaActiva(n) {
    return this.outputState[n - 1] !== this.idleOn(n);
  }

  progLocal(clave, ms, fn) {
    clearTimeout(this.localTimers.get(clave));
    this.localTimers.set(clave, setTimeout(() => {
      this.localTimers.delete(clave);
      fn();
    }, ms));
  }

  cancelLocal(clave) {
    clearTimeout(this.localTimers.get(clave));
    this.localTimers.delete(clave);
  }

  /** Aplica una configuración nueva; si cambia la conexión o E/S, reinicia. */
  actualizarConfig(cfg) {
    const conexion = ['host', 'port', 'deviceId', 'username', 'password'].some((k) => cfg[k] !== this.cfg[k]);
    const io = cfg.inputs !== this.cfg.inputs || cfg.outputs !== this.cfg.outputs;
    const ioCfg = JSON.stringify(cfg.io) !== JSON.stringify(this.cfg.io);
    const estabaConectado = this.state === 'connected' || this.state === 'connecting';
    if (conexion || io) this.desconectar();
    this.cfg = cfg;
    if (io) this.resetIO();
    else if (ioCfg) this.limpiarTimers();
    if (conexion || io) {
      if (estabaConectado) this.conectar();
    } else {
      this.programarHealth();
      if (this.state === 'connected') {
        this.publicarInfo();
        if (ioCfg) this.publicarSalidas();
        this.publicarHealth();
      }
    }
    this.cambio();
  }

  cambio() {
    this.emit('change', this);
  }

  vista() {
    const { password, ...resto } = this.cfg;
    return {
      ...resto,
      hasPassword: Boolean(password),
      conn: { state: this.state, error: this.error },
      alarm: this.alarm,
      manualAlarm: this.manual,
      alarmReasons: [...this.motivos.values()],
      warnings: advertencias(this.cfg),
      scenario: this.scenario,
      inputState: this.inputState,
      outputState: this.outputState,
      commands: this.commands,
      activity: this.activity,
      card: this.card ? { id: this.card.id, name: this.card.s.name } : null,
    };
  }

  anotar(dir, topic, payload) {
    this.activity.unshift({ t: hora(), dir, topic, payload });
    if (this.activity.length > MAX_LOG) this.activity.length = MAX_LOG;
  }

  anotarSistema(texto) {
    this.anotar('sys', '', texto);
  }

  publicar(sub, obj) {
    const topic = `${this.base}/${sub}`;
    const payload = JSON.stringify(obj);
    if (!this.client || this.state !== 'connected') {
      this.anotarSistema(`No conectado: no se publicó ${sub}`);
      return;
    }
    this.client.publish(topic, payload, { qos: 0 }, (err) => {
      if (err) {
        this.anotarSistema(`Error publicando ${sub}: ${err.message}`);
        this.cambio();
      }
    });
    this.anotar('out', topic, payload);
  }

  // ---------- conexión ----------
  conectar() {
    if (this.client) return;
    const { host, port, username, password, deviceId } = this.cfg;
    this.state = 'connecting';
    this.error = '';
    this.anotarSistema(`Conectando a mqtt://${host}:${port} como "${username}"`);
    const client = mqtt.connect(`mqtt://${host}:${port}`, {
      username: username || undefined,
      password: password || undefined,
      clientId: `accsim-${deviceId}-${crypto.randomBytes(3).toString('hex')}`,
      reconnectPeriod: 3000,
      connectTimeout: 10000,
      clean: true,
    });
    this.client = client;

    client.on('connect', () => {
      if (this.client !== client) return;
      this.state = 'connected';
      this.error = '';
      this.t0 = Date.now();
      this.anotarSistema('Conectado al broker');
      client.subscribe(`${this.base}/commands`, (err, granted) => {
        if (err || (granted && granted.some((g) => g.qos === 128))) {
          this.anotarSistema(`No se pudo suscribir a commands${err ? `: ${err.message}` : ' (denegado)'}`);
          this.cambio();
        }
      });
      // Lector NFC del dispositivo: el servidor envía comandos de grabación (ver README, protocolo nfc).
      client.subscribe(`${this.base}/nfc/cmd`, (err) => {
        if (err) this.anotarSistema(`No se pudo suscribir a nfc/cmd: ${err.message}`);
      });
      this.publicarInfo();
      this.publicarSalidas();
      this.publicarHealth();
      this.programarHealth();
      this.cambio();
    });
    client.on('message', (topic, buf) => {
      if (this.client !== client) return;
      this.alRecibir(topic, buf.toString());
    });
    client.on('reconnect', () => {
      if (this.client !== client) return;
      this.state = 'connecting';
      this.cambio();
    });
    client.on('error', (e) => {
      if (this.client !== client) return;
      const msg = e?.message || String(e);
      this.state = 'error';
      this.error = traducirError(msg, this.cfg);
      this.anotarSistema(`Error: ${this.error}`);
      if (/not authorized|bad user|refused|identifier rejected|protocol/i.test(msg)) {
        // Credenciales o permisos mal: no tiene sentido reintentar solo.
        this.limpiarTimers();
        client.removeAllListeners();
        client.on('error', () => {});
        client.end(true);
        this.client = null;
      }
      this.cambio();
    });
    client.on('close', () => {
      if (this.client !== client) return;
      if (this.state === 'connected') {
        this.state = 'connecting';
        this.anotarSistema('Conexión cerrada, reintentando');
        clearInterval(this.healthTimer);
        this.healthTimer = null;
        this.cambio();
      }
    });
    this.cambio();
  }

  desconectar() {
    const client = this.client;
    this.client = null;
    clearInterval(this.healthTimer);
    this.healthTimer = null;
    if (this.nfcWait) clearTimeout(this.nfcWait.timer);
    this.nfcWait = null;
    this.limpiarTimers();
    if (client) {
      client.removeAllListeners();
      client.on('error', () => {});
      client.end(true);
    }
    if (this.state !== 'disconnected') this.anotarSistema('Desconectado');
    this.state = 'disconnected';
    this.error = '';
    this.cambio();
  }

  /** Cancela escenarios, pulsos y pulsaciones en curso y devuelve E/S a reposo. */
  limpiarTimers() {
    for (const t of [...this.pulseTimers.values(), ...this.pressTimers.values(), ...this.scenarioTimers]) clearTimeout(t);
    this.pulseTimers.clear();
    this.pressTimers.clear();
    this.scenarioTimers = [];
    for (const t of this.localTimers.values()) clearTimeout(t);
    this.localTimers.clear();
    this.refsSalida.clear();
    this.mantenidas.clear();
    this.motivos.clear();
    this.manual = false;
    this.alarmaPrev = false;
    this.scenario = '';
    this.resetIO();
  }

  // ---------- publicación ----------
  publicarInfo() {
    const { kind, inputs, outputs, io } = this.cfg;
    this.publicar('info', { kind, model: `SIM-${kind.toUpperCase()}-1`, firmware: '0.1.0-sim', inputs, outputs, io: { inputs: io.inputs, outputs: io.outputs } });
  }

  /** Evento de salida: {"output":n,"state":"active|inactive"} (sin "input"). */
  publicarSalida(n) {
    this.publicar('events', { output: n, state: this.salidaActiva(n) ? 'active' : 'inactive' });
  }

  /** Sincroniza el estado actual de todas las salidas (al conectar o al cambiar la config de E/S). */
  publicarSalidas() {
    for (let n = 1; n <= this.cfg.outputs; n++) this.publicarSalida(n);
  }

  publicarHealth() {
    // En alarma se informa la causa (primer motivo activo; "manual" si solo está forzada a mano).
    const reason = this.alarm ? (this.motivos.values().next().value?.reason ?? 'manual') : undefined;
    this.publicar('health', {
      status: this.alarm ? 'alarm' : 'online',
      ...(reason ? { reason } : {}),
      uptime: Math.round((Date.now() - this.t0) / 1000),
      temp: rnd(28, 38),
      rssi: Math.round(rnd(-70, -50)),
    });
    this.cambio();
  }

  programarHealth() {
    clearInterval(this.healthTimer);
    this.healthTimer = null;
    if (this.state !== 'connected') return;
    this.healthTimer = setInterval(() => this.publicarHealth(), this.cfg.healthInterval * 1000);
  }

  // ---------- estado publicado ----------
  /** Interruptor manual "Forzar alarma". */
  setAlarma(on) {
    this.manual = Boolean(on);
    this.evaluarAlarma();
  }

  /** Recalcula la alarma efectiva y publica health si cambió. */
  evaluarAlarma() {
    const ef = this.alarm;
    if (ef !== this.alarmaPrev) {
      this.alarmaPrev = ef;
      this.anotarSistema(ef ? 'Estado: alarma' : 'Estado: en línea');
      if (this.state === 'connected') this.publicarHealth();
      else this.cambio();
    } else {
      this.cambio();
    }
  }

  agregarMotivo(clave, reason, input) {
    if (!this.motivos.has(clave)) {
      this.motivos.set(clave, { reason, input });
      this.anotarSistema(`Alarma (${reason}) en entrada ${input}`);
    }
    this.evaluarAlarma();
  }

  quitarMotivo(clave) {
    if (this.motivos.delete(clave)) this.evaluarAlarma();
  }

  // ---------- entradas ----------
  /** `activa` es el estado lógico (para NC, contacto abierto). */
  setEntrada(n, activa) {
    if (!Number.isInteger(n) || n < 1 || n > this.cfg.inputs) throw new Error('Entrada fuera de rango');
    activa = Boolean(activa);
    if (this.inputState[n - 1] === activa) return;
    this.inputState[n - 1] = activa;
    const e = this.cfg.io.inputs[n - 1];
    let reason;
    let forzada = false;
    if (activa) {
      if (e.type === 'rex') reason = 'rex';
      else if (e.type === 'tamper') reason = 'tamper';
      else if (e.type === 'alarm') reason = 'alarm';
      else if (e.type === 'door' && e.output && !this.salidaActiva(e.output)) {
        reason = 'forced';
        forzada = true;
      }
    }
    this.publicar('events', { input: n, state: activa ? 'active' : 'inactive', ...(reason ? { reason } : {}) });
    this.logicaEntrada(n, e, activa, forzada);
    this.cambio();
  }

  logicaEntrada(n, e, activa, forzada) {
    if (e.type === 'rex') {
      if (activa && e.output) {
        this.anotarSistema(`Botón de salida: pulso local de la salida ${e.output}`);
        this.aplicarComando(e.output, 'pulse');
      }
    } else if (e.type === 'door') {
      if (activa) {
        this.cancelLocal(`close:${n}`);
        if (forzada) this.agregarMotivo(`forced:${n}`, 'forced', n);
        this.progLocal(`held:${n}`, e.heldOpenSec * 1000, () => {
          this.agregarMotivo(`held:${n}`, 'held_open', n);
          this.publicar('events', { input: n, state: 'active', reason: 'held_open' });
        });
      } else {
        this.cancelLocal(`held:${n}`);
        this.quitarMotivo(`held:${n}`);
        if (this.motivos.has(`forced:${n}`)) this.progLocal(`close:${n}`, 10000, () => this.quitarMotivo(`forced:${n}`));
      }
    } else if (e.type === 'tamper' || e.type === 'alarm') {
      const clave = `${e.type}:${n}`;
      if (activa) this.agregarMotivo(clave, e.type, n);
      else this.quitarMotivo(clave);
      const o = e.output;
      const tipoSal = o ? this.cfg.io.outputs[o - 1]?.type : null;
      if (o && (tipoSal === 'siren' || tipoSal === 'light')) {
        const refs = this.refsSalida.get(o) ?? new Set();
        this.refsSalida.set(o, refs);
        if (activa) {
          refs.add(n);
          clearTimeout(this.pulseTimers.get(o));
          this.pulseTimers.delete(o);
          this.cambiarSalida(o, !this.idleOn(o));
        } else {
          refs.delete(n);
          if (!refs.size) this.cambiarSalida(o, this.idleOn(o));
        }
      }
    }
  }

  pulsarEntrada(n) {
    if (!Number.isInteger(n) || n < 1 || n > this.cfg.inputs) throw new Error('Entrada fuera de rango');
    clearTimeout(this.pressTimers.get(n));
    this.setEntrada(n, true);
    this.pressTimers.set(
      n,
      setTimeout(() => {
        this.pressTimers.delete(n);
        this.setEntrada(n, false);
      }, 1000),
    );
  }

  // ---------- comandos ----------
  // ---------- lector NFC (tarjetas virtuales) ----------
  /** Coloca (o retira, con null) una tarjeta virtual sobre el lector de este dispositivo. */
  colocarTarjeta(card) {
    this.card = card;
    this.anotarSistema(card ? `Tarjeta "${card.s.name}" colocada sobre el lector` : 'Tarjeta retirada del lector');
    if (card && this.nfcWait) {
      const w = this.nfcWait;
      this.nfcWait = null;
      clearTimeout(w.timer);
      this.responderDeteccion(w);
    }
    this.cambio();
  }

  /**
   * "Presentar tarjeta": publica {"card":{"uid":"<hex>"},"reader":1} en events. La tarjeta sigue sobre el lector para que el
   * servidor la lea por el protocolo nfc/cmd y decida el acceso (ver README).
   */
  presentarTarjeta() {
    if (!this.card) throw new Error('No hay una tarjeta virtual sobre el lector');
    if (this.state !== 'connected') throw new Error('Conectá el dispositivo para presentar la tarjeta');
    const { uid } = this.card.activate(); // con UID aleatorio, el que "lee" el lector en esta presentación
    this.anotarSistema(`Tarjeta "${this.card.s.name}" presentada al lector`);
    this.publicar('events', { card: { uid }, reader: 1 });
    this.cambio();
  }

  /**
   * "Simular acceso denegado": presenta una tarjeta ajena a OmniGuard (UID aleatorio de 7 bytes, DESFire en blanco, sin
   * aplicaciones). Queda sobre el lector solo el tiempo que dura la lectura del servidor y luego se restituye la anterior.
   * El servidor la deniega (sin aplicación de OmniGuard: "tarjeta_no_grabada").
   */
  presentarDesconocida() {
    if (this.state !== 'connected') throw new Error('Conectá el dispositivo para presentar la tarjeta');
    if (this.tempCard) throw new Error('Ya hay una tarjeta desconocida sobre el lector');
    const previa = this.card;
    const ajena = new VirtualDesfireCard(VirtualDesfireCard.blank('Tarjeta desconocida'));
    this.tempCard = ajena;
    this.colocarTarjeta(ajena);
    this.presentarTarjeta();
    setTimeout(() => {
      this.tempCard = null;
      if (this.card === ajena) this.colocarTarjeta(previa);
    }, 7000).unref?.();
  }

  responderDeteccion(w) {
    const a = this.card.activate();
    this.publicar('nfc/resp', { sid: w.sid, seq: w.seq, ok: true, uid: a.uid, atqa: a.atqa, sak: a.sak });
  }

  alRecibirNfc(texto) {
    let m;
    try {
      m = JSON.parse(texto);
    } catch {
      return;
    }
    const base = { sid: m.sid, seq: m.seq };
    if (m.op === 'detect') {
      if (this.nfcWait) clearTimeout(this.nfcWait.timer);
      if (this.card) return this.responderDeteccion(base);
      const timeoutMs = Math.min(Math.max(Number(m.timeoutMs) || 30000, 1000), 120000);
      const timer = setTimeout(() => {
        this.nfcWait = null;
        this.publicar('nfc/resp', { ...base, ok: false, error: 'Tiempo de espera agotado: no se detectó ninguna tarjeta.' });
      }, timeoutMs);
      this.nfcWait = { ...base, timer };
    } else if (m.op === 'apdu') {
      if (!this.card) return this.publicar('nfc/resp', { ...base, ok: false, error: 'No hay tarjeta sobre el lector.' });
      try {
        const r = this.card.transmit(Buffer.from(String(m.apdu ?? ''), 'hex'));
        this.publicar('nfc/resp', { ...base, ok: true, resp: r.toString('hex').toUpperCase() });
      } catch (e) {
        this.publicar('nfc/resp', { ...base, ok: false, error: e.message });
      }
    } else if (m.op === 'end') {
      if (this.nfcWait) clearTimeout(this.nfcWait.timer);
      this.nfcWait = null;
      this.publicar('nfc/resp', { ...base, ok: true });
    }
  }

  alRecibir(topic, texto) {
    if (topic.endsWith('/nfc/cmd')) {
      this.anotar('in', topic, texto.length > 160 ? `${texto.slice(0, 160)}…` : texto);
      return this.alRecibirNfc(texto);
    }
    this.anotar('in', topic, texto);
    let cmd;
    try {
      cmd = JSON.parse(texto);
    } catch {
      return this.rechazar(texto, 'JSON inválido');
    }
    const out = cmd?.output;
    if (!Number.isInteger(out) || out < 1 || out > this.cfg.outputs) return this.rechazar(texto, 'salida inexistente');
    if (!['on', 'off', 'pulse'].includes(cmd.action)) return this.rechazar(texto, 'acción desconocida');
    this.commands.unshift({ t: hora(), output: out, action: cmd.action });
    if (this.commands.length > MAX_CMDS) this.commands.length = MAX_CMDS;
    this.aplicarComando(out, cmd.action);
    this.cambio();
  }

  rechazar(texto, motivo) {
    this.commands.unshift({ t: hora(), output: 0, action: `ignorado (${motivo})`, raw: texto.slice(0, 80) });
    if (this.commands.length > MAX_CMDS) this.commands.length = MAX_CMDS;
    this.cambio();
  }

  /** on/off ponen el nivel literal; pulse pasa al nivel contrario al reposo durante pulseSec y vuelve a reposo. */
  aplicarComando(out, action) {
    clearTimeout(this.pulseTimers.get(out));
    this.pulseTimers.delete(out);
    if (action === 'on') this.cambiarSalida(out, true);
    else if (action === 'off') this.cambiarSalida(out, false);
    else {
      this.cambiarSalida(out, !this.idleOn(out));
      this.pulseTimers.set(
        out,
        setTimeout(() => {
          this.pulseTimers.delete(out);
          this.cambiarSalida(out, this.idleOn(out));
        }, this.cfg.io.outputs[out - 1].pulseSec * 1000),
      );
    }
  }

  puertasDe(out) {
    return this.cfg.io.inputs.filter((e) => e.type === 'door' && e.output === out).map((e) => e.n);
  }

  cambiarSalida(out, valor) {
    const antes = this.salidaActiva(out);
    this.outputState[out - 1] = valor;
    const despues = this.salidaActiva(out);
    // Cualquiera sea el origen (comando, botón de salida, sirena por alarma, fin de pulso) se informa el cambio.
    if (despues !== antes) this.publicarSalida(out);
    if (this.cfg.physicalDoor && this.cfg.io.outputs[out - 1].type === 'lock') {
      if (despues && !antes) {
        // Apertura normal: las puertas asociadas se abren 1 s después de activarse la cerradura.
        for (const n of this.puertasDe(out)) {
          this.progLocal(`fisica:${n}`, 1000, () => {
            if (this.salidaActiva(out)) this.setEntrada(n, true);
          });
        }
      } else if (!despues && antes) {
        for (const n of this.puertasDe(out)) {
          this.cancelLocal(`fisica:${n}`);
          if (!this.mantenidas.has(n)) this.setEntrada(n, false);
        }
      }
    }
    this.cambio();
  }

  // ---------- escenarios ----------
  /** Los escenarios solo manipulan la entrada de la puerta; la detección la hace la lógica local. */
  escenario(nombre, input) {
    if (this.state !== 'connected') throw new Error('Conectá el dispositivo para correr un escenario');
    if (this.scenario) throw new Error('Ya hay un escenario en curso');
    const puertas = this.cfg.io.inputs.filter((e) => e.type === 'door');
    if (!puertas.length) throw new Error('No hay entradas de tipo sensor de puerta');
    let door = puertas[0];
    if (input !== undefined && input !== null) {
      door = puertas.find((e) => e.n === input);
      if (!door) throw new Error('La entrada elegida no es un sensor de puerta');
    }
    const n = door.n;
    if (this.inputState[n - 1]) throw new Error(`La entrada ${n} ya está activa`);
    const programar = (ms, fn) => {
      const t = setTimeout(() => {
        this.scenarioTimers = this.scenarioTimers.filter((x) => x !== t);
        fn();
      }, ms);
      this.scenarioTimers.push(t);
    };
    const fin = () => {
      this.mantenidas.delete(n);
      this.scenario = '';
      this.cambio();
    };
    if (nombre === 'forzada') {
      // Puerta abierta sin que la cerradura se haya activado; la lógica local detecta la fuerza.
      this.scenario = `Puerta forzada (entrada ${n})`;
      this.mantenidas.add(n);
      this.setEntrada(n, true);
      programar(5000, () => {
        this.setEntrada(n, false);
        fin();
      });
    } else if (nombre === 'abierta') {
      // Apertura autorizada (pulso de la cerradura) y la puerta queda abierta más allá de heldOpenSec.
      this.scenario = `Puerta abierta demasiado tiempo (entrada ${n}, ${door.heldOpenSec + 5} s)`;
      this.mantenidas.add(n);
      if (door.output) this.aplicarComando(door.output, 'pulse');
      programar(500, () => this.setEntrada(n, true));
      programar((door.heldOpenSec + 5) * 1000, () => {
        this.setEntrada(n, false);
        fin();
      });
    } else {
      throw new Error('Escenario desconocido');
    }
    this.anotarSistema(`Escenario: ${this.scenario}`);
    this.cambio();
  }
}
function traducirError(msg, cfg) {
  if (/not authorized|bad user/i.test(msg)) return `Credenciales incorrectas (${msg})`;
  if (/ECONNREFUSED/.test(msg)) return `No se pudo conectar a ${cfg.host}:${cfg.port} (conexión rechazada)`;
  if (/ENOTFOUND/.test(msg)) return `No se encontró el host ${cfg.host}`;
  if (/ETIMEDOUT|timeout/i.test(msg)) return `Tiempo de espera agotado conectando a ${cfg.host}:${cfg.port}`;
  return msg;
}
