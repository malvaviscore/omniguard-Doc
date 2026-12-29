// Simulador de dispositivo OmniGuard.
// Uso: npm run simulate -- --username cam01 --password secreto123 --deviceId 1
// Opciones (arg o env): --host MQTT_HOST, --port MQTT_PORT, --username MQTT_USERNAME,
// --password MQTT_PASSWORD, --deviceId DEVICE_ID, --interval INTERVAL (segundos), --alarmRate (0..1)
// Control de acceso (formato provisional):
//   --kind reader|controller|io   publica .../info al conectar (KIND)
//   --input-every N               publica un evento de entrada cada N segundos (INPUT_EVERY)
//   --inputs N / --outputs N      cantidad de E/S declarada en info (por defecto 8 / 4)
//   --input-state active|inactive estado publicado en los eventos (por defecto active)
// Imprime los comandos recibidos en .../commands.
import mqtt from 'mqtt';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) {
    const [k, v] = a.slice(2).split('=');
    args[k] = v ?? process.argv[++i];
  }
}
const opt = (name, env, def) => args[name] ?? process.env[env] ?? def;

const host = opt('host', 'MQTT_HOST', 'localhost');
const port = Number(opt('port', 'MQTT_PORT', 1883));
const username = opt('username', 'MQTT_USERNAME', '');
const password = opt('password', 'MQTT_PASSWORD', '');
const deviceId = opt('deviceId', 'DEVICE_ID', '1');
const interval = Number(opt('interval', 'INTERVAL', 5)) * 1000;
const alarmRate = Number(opt('alarmRate', 'ALARM_RATE', 0.1));
const kind = opt('kind', 'KIND', '');
const inputEvery = Number(opt('input-every', 'INPUT_EVERY', 0)) * 1000;
const inputs = Number(opt('inputs', 'INPUTS', 8));
const outputs = Number(opt('outputs', 'OUTPUTS', 4));
const inputState = opt('input-state', 'INPUT_STATE', 'active');
const base = `omnicontrol/devices/${deviceId}`;
const topic = `${base}/health`;

const client = mqtt.connect(`mqtt://${host}:${port}`, {
  username,
  password,
  clientId: `sim-${deviceId}-${Math.random().toString(16).slice(2, 8)}`,
  reconnectPeriod: 3000,
});

const t0 = Date.now();
let timer;
let inputTimer;
let inputN = 0;
const rnd = (min, max) => Math.round((min + Math.random() * (max - min)) * 10) / 10;

function publish() {
  const status = Math.random() < alarmRate ? 'alarm' : 'online';
  const payload = {
    status,
    uptime: Math.round((Date.now() - t0) / 1000),
    temp: rnd(20, 45),
    rssi: Math.round(rnd(-85, -40)),
  };
  client.publish(topic, JSON.stringify(payload), { qos: 0 }, (err) => {
    if (err) console.error('Error publicando:', err.message);
    else console.log(`-> ${topic} ${JSON.stringify(payload)}`);
  });
}

function publishInfo() {
  const info = { kind, model: `SIM-${kind.toUpperCase()}-1`, firmware: '0.1.0-sim', inputs, outputs };
  client.publish(`${base}/info`, JSON.stringify(info), { qos: 0 }, (err) => {
    if (err) console.error('Error publicando info:', err.message);
    else console.log(`-> ${base}/info ${JSON.stringify(info)}`);
  });
}

function publishInput() {
  inputN = (inputN % Math.max(1, inputs)) + 1;
  const ev = { input: inputN, state: inputState };
  client.publish(`${base}/events`, JSON.stringify(ev), { qos: 0 }, (err) => {
    if (err) console.error('Error publicando evento:', err.message);
    else console.log(`-> ${base}/events ${JSON.stringify(ev)}`);
  });
}

client.on('connect', () => {
  console.log(`Conectado a mqtt://${host}:${port} como "${username}" (dispositivo ${deviceId})`);
  client.subscribe(`${base}/commands`, (err) => {
    if (err) console.error('Error suscribiendo a commands:', err.message);
  });
  if (kind) publishInfo();
  publish();
  clearInterval(timer);
  timer = setInterval(publish, interval);
  clearInterval(inputTimer);
  if (inputEvery > 0) inputTimer = setInterval(publishInput, inputEvery);
});
client.on('message', (t, buf) => console.log(`<- COMANDO ${t} ${buf.toString()}`));
client.on('error', (e) => console.error('Error MQTT:', e.message));
client.on('close', () => console.log('Conexión cerrada'));

process.on('SIGINT', () => {
  clearInterval(timer);
  clearInterval(inputTimer);
  client.end(false, () => process.exit(0));
});
