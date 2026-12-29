// Plantillas HTML: {{>parcial}}, {{#clave}}…{{/clave}}, {{^clave}}…{{/clave}}, {{clave}} (escapada), {{{clave}}} (HTML propio)
// y {{captura:nombre|texto alternativo}} (se omite si no existe publico/img/capturas/<nombre>.webp).
import fs from 'node:fs';
import path from 'node:path';
import { RAIZ } from './config.js';
import { escapar } from './comun.js';

const CARPETA = path.join(RAIZ, 'plantillas');
const guardadas = new Map();
const abrir = (n) => {
  if (!guardadas.has(n)) guardadas.set(n, fs.readFileSync(path.join(CARPETA, `${n}.html`), 'utf8'));
  return guardadas.get(n);
};

const CAMPOS_EMPRESA = ['nombre', 'historia', 'ciudad', 'correo', 'telefono'];

/** Datos de empresa: solo los que tengan texto. Archivo ausente o ilegible: ninguno. */
export function datosEmpresa(archivo) {
  let j = {};
  try {
    j = JSON.parse(fs.readFileSync(archivo, 'utf8').replace(/^\uFEFF/, '')) ?? {};
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn(`empresa.json ilegible: ${e.message}`);
  }
  const d = {};
  for (const c of CAMPOS_EMPRESA) if (typeof j[c] === 'string' && j[c].trim()) d[`empresa_${c}`] = j[c].trim();
  if (Object.keys(d).length) d.empresa = true;
  if (d.empresa_correo || d.empresa_telefono || d.empresa_ciudad) d.empresa_contacto = true;
  return d;
}

const hayCaptura = (publico, n) => fs.existsSync(path.join(publico, 'img', 'capturas', `${n}.webp`));

const AVISO = 'Pantallas de OmniGuard con datos y escenas simulados';

function figura(publico, nombre, alt, portada, conAviso) {
  if (!hayCaptura(publico, nombre)) return '';
  const [ancho, alto] = nombre === 'consola' ? [1440, 900] : [1120, 700];
  const pie = conAviso ? `<figcaption>${AVISO}</figcaption>` : '';
  const carga = portada ? 'fetchpriority="high"' : 'loading="lazy"';
  return `<figure class="captura"><img src="/img/capturas/${nombre}.webp" width="${ancho}" height="${alto}" ${carga} alt="${escapar(alt)}">${pie}</figure>`;
}

export function render(nombre, datos, publico) {
  const todo = { ...datos, captura_consola: hayCaptura(publico, 'consola') };
  const partes = (t) => t.replace(/\{\{>([\w-]+)\}\}/g, (_, n) => partes(abrir(n)));
  const bloques = (t) => t.replace(/\{\{([#^])(\w+)\}\}([\s\S]*?)\{\{\/\2\}\}/g, (_, tipo, k, dentro) => ((tipo === '#') === !!todo[k] ? bloques(dentro) : ''));
  let capturas = 0; // el aviso va solo bajo la primera captura de cada página
  // Una sola pasada final: lo que se inserta no se vuelve a interpretar.
  const ponerCaptura = (cap, alt, portada) => {
    const html = figura(publico, cap, alt, portada, capturas === 0);
    if (html) capturas++;
    return html;
  };
  return bloques(partes(abrir(nombre))).replace(
    /\{\{\{(\w+)\}\}\}|\{\{captura:([\w-]+)\|([^}|]+)(\|portada)?\}\}|\{\{(\w+)\}\}/g,
    (_, crudo, cap, alt, portada, k) => (crudo ? String(todo[crudo] ?? '') : cap ? ponerCaptura(cap, alt, portada) : escapar(todo[k])),
  );
}
