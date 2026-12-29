// Lector estricto de multipart/form-data. Devuelve [{ name, filename, data }] o lanza Error.
const mal = (m) => new Error(`multipart: ${m}`);

export function limiteDe(contentType) {
  const m = /^multipart\/form-data\s*;(?:.*?;)?\s*boundary=(?:"([^"]{1,70})"|([^\s;"]{1,70}))/i.exec(String(contentType ?? ''));
  return m ? (m[1] ?? m[2]) : null;
}

export function leerMultipart(cuerpo, limite, maxPartes = 30) {
  const delim = Buffer.from(`--${limite}`);
  const sep = Buffer.from(`\r\n--${limite}`);
  if (!cuerpo.subarray(0, delim.length).equals(delim)) throw mal('sin inicio');
  const partes = [];
  let pos = delim.length;
  for (;;) {
    const marca = cuerpo.toString('latin1', pos, pos + 2);
    if (marca === '--') return partes; // cierre
    if (marca !== '\r\n') throw mal('delimitador');
    pos += 2;
    const finCab = cuerpo.indexOf('\r\n\r\n', pos);
    if (finCab < 0 || finCab - pos > 2048) throw mal('cabeceras');
    const cabeceras = cuerpo.toString('utf8', pos, finCab).split('\r\n');
    const disp = cabeceras.find((l) => /^content-disposition:\s*form-data\s*;/i.test(l));
    if (!disp) throw mal('sin disposición');
    const name = /;\s*name="([^"]*)"/i.exec(disp)?.[1];
    if (!name) throw mal('sin nombre');
    const filename = /;\s*filename="([^"]*)"/i.exec(disp)?.[1] ?? null;
    const ini = finCab + 4;
    const fin = cuerpo.indexOf(sep, ini);
    if (fin < 0) throw mal('sin cierre');
    partes.push({ name, filename, data: cuerpo.subarray(ini, fin) });
    if (partes.length > maxPartes) throw mal('demasiadas partes');
    pos = fin + sep.length;
  }
}
