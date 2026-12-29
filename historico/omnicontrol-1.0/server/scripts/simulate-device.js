// Simulador de dispositivo OmniControl.
// Uso: npm run simulate -- --username cam01 --password secreto123 --deviceId 1
// Opciones (arg o env): --host MQTT_HOST, --port MQTT_PORT, --username MQTT_USERNAME,
// --password MQTT_PASSWORD, --deviceId DEVICE_ID, --interval INTERVAL (segundos), --alarmRate (0..1)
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
const topic = `omnicontrol/devices/${deviceId}/health`;

const client = mqtt.connect(`mqtt://${host}:${port}`, {
  username,
  password,
  clientId: `sim-${deviceId}-${Math.random().toString(16).slice(2, 8)}`,
  reconnectPeriod: 3000,
});

const t0 = Date.now();
let timer;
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

client.on('connect', () => {
  console.log(`Conectado a mqtt://${host}:${port} como "${username}" (dispositivo ${deviceId})`);
  publish();
  clearInterval(timer);
  timer = setInterval(publish, interval);
});
client.on('error', (e) => console.error('Error MQTT:', e.message));
client.on('close', () => console.log('Conexión cerrada'));

process.on('SIGINT', () => {
  clearInterval(timer);
  client.end(false, () => process.exit(0));
});
