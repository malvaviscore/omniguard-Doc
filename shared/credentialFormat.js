// Formato de datos de acreditaciones (cliente): N° correlativo de 6 dígitos y RUN chileno. Sin dependencias.

/** N° de tarjeta visible: 000001. */
export const padNo = (n) => (n === null || n === undefined || n === '' ? '' : String(n).padStart(6, '0'));

/** Dígito verificador (módulo 11) de un cuerpo numérico: '0'-'9' o 'K'. */
export function runDv(body) {
  let sum = 0;
  let mul = 2;
  for (let n = Number(body); n > 0; n = Math.floor(n / 10)) {
    sum += (n % 10) * mul;
    mul = mul === 7 ? 2 : mul + 1;
  }
  const r = 11 - (sum % 11);
  return r === 11 ? '0' : r === 10 ? 'K' : String(r);
}

/** "12345678-5" / "123456785" -> "12.345.678-5" (formatea mientras se escribe; no valida). */
export function formatRunInput(input) {
  const s = String(input ?? '').replace(/[^0-9kK]/g, '').toUpperCase().replace(/K(?=.)/g, '');
  if (s.length <= 1) return s;
  const body = s.slice(0, -1).replace(/\D/g, '').slice(0, 8);
  return `${body.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${s.slice(-1)}`;
}

/** Valida un RUN escrito por el usuario. Devuelve '' si es válido (o vacío) o el mensaje de error. */
export function runError(input) {
  const s = String(input ?? '').replace(/[.\s]/g, '').toUpperCase();
  if (!s) return '';
  const m = /^(\d{1,8})-?([0-9K])$/.exec(s);
  if (!m) return 'RUN incompleto o con formato inválido.';
  if (Number(m[1]) < 1 || runDv(m[1]) !== m[2]) return 'El dígito verificador no corresponde.';
  return '';
}

/** "12345678-5" -> "12.345.678-5". */
export const formatRun = (run) => (run ? formatRunInput(run) : '');
