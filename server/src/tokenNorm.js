// Tokens de perfil ONVIF: siempre texto. La librería onvif entrega "0","1","2" como números y, al enlazarlos como
// parámetros SQL, quedaban guardados como "0.0","1.0","2.0" en columnas TEXT. Se normalizan ambas formas.
export function normToken(t) {
  if (t == null || t === '') return null;
  const s = String(t);
  const m = /^(-?\d+)\.0+$/.exec(s);
  return m ? m[1] : s;
}

/** Perfiles (JSON ya parseado) con `token` normalizado a texto. */
export function normProfiles(profiles) {
  if (!Array.isArray(profiles)) return [];
  return profiles.map((p) => (p && p.token != null ? { ...p, token: normToken(p.token) } : p));
}
