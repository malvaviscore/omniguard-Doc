// Reglas de la contraseña ARI en la interfaz (el proceso principal del escritorio las vuelve a comprobar).
// Se excluyen ; \ comillas y espacios, que ari.conf interpreta.
export const CLAVE_RE = /^[A-Za-z0-9!@#%+=._-]{12,64}$/;
const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#%+=._-';

/** Contraseña aleatoria sin sesgo (se descartan los bytes que no reparten parejo). */
export function generarClave(largo = 24) {
  const tope = 256 - (256 % ALFABETO.length);
  let out = '';
  while (out.length < largo) {
    for (const b of crypto.getRandomValues(new Uint8Array(largo))) {
      if (b < tope && out.length < largo) out += ALFABETO[b % ALFABETO.length];
    }
  }
  return out;
}
