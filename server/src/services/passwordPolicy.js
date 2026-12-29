// Regla de contraseñas nuevas (auditoría M7). Las contraseñas ya guardadas no se revisan al ingresar.
export const MIN_ADMIN = 12;
export const MIN_OTHER = 8;
const MAX_BYTES = 72; // bcrypt ignora lo que pase de 72 bytes

// Contraseñas comunes (en minúsculas; la comparación ignora mayúsculas).
const COMMON = new Set(`
password password1 password12 password123 password1234 password12345 password123456 password! password1! password123! passw0rd passw0rd1 passw0rd123
p@ssw0rd p@ssw0rd1 p@ssw0rd123 p@ssword p@ssword1 pass1234 pass12345 passpass passwd123 mypassword mypassword1 password2024 password2025 password2026
12345678 123456789 1234567890 12345678910 123456789012 87654321 987654321 0987654321 11111111 00000000 12341234 12121212 11223344 1122334455
123123123 123412341234 123456123456 1234qwer qwer1234 qwerty12 qwerty123 qwerty1234 qwerty12345 qwertyui qwertyuiop qwertyuiop123 1qaz2wsx 1qaz2wsx3edc
1q2w3e4r 1q2w3e4r5t 1q2w3e4r5t6y q1w2e3r4 q1w2e3r4t5 zaq12wsx asdfghjk asdfghjkl asdf1234 zxcvbnm123 abcd1234 abc12345 abc123456 1234abcd a1b2c3d4
aa123456 a12345678 123456aa 123456ab 12345678a
iloveyou iloveyou1 princess sunshine sunshine1 football football1 baseball basketball superman superman1 batman123 trustno1 welcome1 welcome123
welcome2024 welcome2025 welcome2026 letmein1 letmein123 monkey123 dragon123 master123 shadow123 michael1 jennifer jordan23 starwars starwars1
whatever computer computer1 internet internet1 samsung123 google123 facebook linkedin changeme changeme1 changeme123 secret123 secret1234
default123 temporal temporal1 temporal123 prueba123 prueba1234 test1234 test12345 testtest demo1234 demodemo guest123 user1234 usuario1 usuario123 usuario1234
admin123 admin1234 admin12345 admin123456 admin12345678 admin@123 admin@1234 admin2024 admin2025 admin2026 adminadmin admin123admin administrator
administrator1 administrador administrador1 administrador123 root1234 root12345 rootroot toor1234 superuser supervisor supervisor1 supervisor123 operador
operador1 operador123 operator123 sistema123 sistemas123 soporte123 support123 servicio123 tecnico123 instalador instalador123
contraseña contraseña1 contraseña12 contraseña123 contraseña1234 contrasena contrasena1 contrasena123 contrasena1234 micontraseña micontrasena
clave123 clave1234 clave12345 miclave123 claveclave acceso123 acceso1234 ingreso123 entrada123 bienvenido bienvenido1 bienvenido123 bienvenida
hola1234 hola12345 holahola holamundo teamo123 tequiero tequiero1 mariposa mariposa1 chocolate futbol123 barcelona realmadrid colocolo1 universidad
santiago1 valparaiso chile123 chile1234 argentina mexico123 colombia peru1234 españa123 alejandro sebastian fernando francisco gabriela valentina
camara123 camaras123 camera123 video1234 seguridad seguridad1 seguridad123 seguridad1234 security security1 security123 vigilancia vigilancia1
vigilancia123 alarma123 portero123 porteria porteria1 porteria123 puerta123 control123 control1234 monitor123 monitoreo monitoreo123 central123
omniguard omniguard1 omniguard123 omniguard1234 omniguard2025 omniguard2026 omniguard@123 omniguardadmin adminomniguard omnicontrol omnicontrol1
omnicontrol123 mqtt1234 mqttmqtt mqtt12345 device123 dispositivo dispositivo1 sensor123 lector123 raspberry raspberry1 raspberry123 raspberrypi
ubuntu123 debian123 windows123 server123 servidor servidor1 servidor123 hikvision hik12345 hikvision123 dahua123 dahua1234 admin888888 888888888
tplink123 ubnt1234 cisco123 cisco1234 router123 asterisk asterisk1 asterisk123 intercom1 intercom123 nvr12345 dvr12345 ipcamera ipcam123
`.split(/\s+/).filter(Boolean));

// Secuencias (ascendentes; también se miran al revés).
const SEQUENCES = ['0123456789'.repeat(8), 'abcdefghijklmnopqrstuvwxyz'.repeat(3), 'qwertyuiopasdfghjklzxcvbnm'];
const BACKWARDS = SEQUENCES.map((s) => [...s].reverse().join(''));

/** Devuelve null si la contraseña sirve, o el mensaje que explica por qué no. */
export function checkPassword(password, { username = '', isAdmin = false } = {}) {
  const min = isAdmin ? MIN_ADMIN : MIN_OTHER;
  if (typeof password !== 'string' || password.trim() === '' || [...password].length < min)
    return `La contraseña debe tener al menos ${min} caracteres.`;
  if (Buffer.byteLength(password, 'utf8') > MAX_BYTES) return 'La contraseña es demasiado larga (máximo 72 bytes).';
  const low = password.toLowerCase();
  const user = String(username).trim().toLowerCase();
  if (user.length >= 4 && low.includes(user)) return 'La contraseña no puede contener el nombre de usuario.';
  if (COMMON.has(low.normalize('NFC'))) return 'Esa contraseña es demasiado común. Elija otra.';
  if (new Set(low).size === 1 || SEQUENCES.some((s) => s.includes(low)) || BACKWARDS.some((s) => s.includes(low)))
    return 'La contraseña no puede ser un solo carácter repetido ni una secuencia.';
  return null;
}
