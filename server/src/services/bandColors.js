// Paleta de la banda inferior de la credencial impresa (manual de marca: "siempre en gama roja o neutra").
// La clave es lo que se guarda en companies.band_color / departments.band_color (NULL = sin definir: hereda / rojo).
export const BAND_KEYS = ['red', 'darkred', 'graphite', 'grey', 'white'];

/**
 * Valida el valor recibido por la API. undefined = no cambia; null o '' = sin definir.
 * Devuelve { value } (undefined | null | clave) o { error }.
 */
export function parseBandColor(v) {
  if (v === undefined) return { value: undefined };
  if (v === null || v === '') return { value: null };
  if (typeof v === 'string' && BAND_KEYS.includes(v)) return { value: v };
  return { error: `Color de banda inválido (use: ${BAND_KEYS.join(', ')}).` };
}

/** Color efectivo: el del departamento, si no el de la empresa, si no rojo. */
export const effectiveBand = (dept, company) => dept ?? company ?? 'red';
