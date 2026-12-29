// RUN chileno (cédula de identidad): normalización, dígito verificador (módulo 11) y formato de visualización.
// Almacenado normalizado como "12345678-9" (sin puntos, DV en mayúscula). En la tarjeta: cuerpo (uint32) + DV (0-9, K = 10).

/** Dígito verificador de un cuerpo numérico: '0'-'9' o 'K'. */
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

/**
 * Acepta con o sin puntos/guion y K/k. Devuelve { value:'12345678-5', body:12345678, dv:'5' } o { error }.
 */
export function normalizeRun(input) {
  const s = String(input ?? '').replace(/[.\s]/g, '').toUpperCase();
  const m = /^(\d{1,8})-?([0-9K])$/.exec(s);
  if (!m) return { error: 'RUN inválido: use el formato 12.345.678-5.' };
  const body = Number(m[1]);
  if (body < 1) return { error: 'RUN inválido.' };
  if (runDv(body) !== m[2]) return { error: 'RUN inválido: el dígito verificador no corresponde.' };
  return { value: `${body}-${m[2]}`, body, dv: m[2] };
}

/** "12345678-5" -> "12.345.678-5" (si no es un RUN normalizado, lo devuelve igual). */
export function formatRun(run) {
  const m = /^(\d{1,8})-([0-9K])$/.exec(String(run ?? ''));
  if (!m) return run ?? '';
  return `${m[1].replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${m[2]}`;
}

/** Dígito verificador <-> byte de la tarjeta (K = 10). */
export const dvToByte = (dv) => (dv === 'K' ? 10 : Number(dv));
export const byteToDv = (b) => (b === 10 ? 'K' : String(b));

/** Teléfono: dígitos, espacios, +, -, paréntesis; 8 a 15 dígitos; '+' solo al inicio. Devuelve { value } o { error }. */
export function normalizePhone(input) {
  const s = String(input ?? '').trim();
  if (!s) return { value: '' };
  if (s.length > 30 || !/^\+?[\d\s\-()]+$/.test(s)) return { error: 'Teléfono inválido: use dígitos, espacios, +, - y paréntesis.' };
  const digits = s.replace(/\D/g, '').length;
  if (digits < 8 || digits > 15) return { error: 'Teléfono inválido: debe tener entre 8 y 15 dígitos.' };
  return { value: s };
}

export function normalizeEmail(input) {
  const s = String(input ?? '').trim();
  if (!s) return { value: '' };
  if (s.length > 120 || !/^[^\s@<>()[\]\\,;:]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(s))
    return { error: 'Correo electrónico inválido.' };
  return { value: s };
}
