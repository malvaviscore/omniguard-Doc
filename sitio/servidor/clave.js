// Crea o cambia la contraseña de la bandeja. Solo interactivo: nunca por argumento ni por tubería.
import { configurar } from './config.js';
import { MIN_CLAVE, guardarClave } from './credencial.js';

function preguntar(texto) {
  return new Promise((resolve) => {
    const { stdin, stdout } = process;
    let valor = '';
    stdout.write(texto);
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    const alDato = (trozo) => {
      for (const c of trozo) {
        if (c === '\r' || c === '\n') {
          stdin.off('data', alDato);
          stdin.setRawMode(false);
          stdin.pause();
          stdout.write('\n');
          return resolve(valor);
        }
        if (c === '\u0003') {
          stdin.setRawMode(false);
          process.exit(1);
        }
        if (c === '\u007f' || c === '\b') valor = valor.slice(0, -1);
        else if (c >= ' ') valor += c;
      }
    };
    stdin.on('data', alDato);
  });
}

async function principal() {
  if (process.argv.length > 2) throw new Error('Este comando no acepta argumentos: la contraseña se escribe cuando se la pide.');
  if (!process.stdin.isTTY) throw new Error('Ejecute este comando en una terminal interactiva.');
  const { datos } = configurar();
  console.log(`Contraseña de la bandeja de solicitudes (datos en ${datos}).`);
  const clave = await preguntar(`Contraseña nueva (mínimo ${MIN_CLAVE} caracteres): `);
  if (clave !== (await preguntar('Repítala: '))) throw new Error('Las contraseñas no coinciden.');
  await guardarClave(datos, clave);
  console.log('Contraseña guardada. Las sesiones abiertas se cierran solas.');
}

principal().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
