// Primer ingreso de `admin`: en una instalación nueva entra con la contraseña en blanco y se le exige cambiarla.
// Las versiones anteriores usaban un código de un solo uso (hash en la base y <carpeta de la base>/codigo-inicial.txt);
// aquí solo queda la limpieza de esos restos.
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { config } from '../config.js';

const META_KEY = 'initial_code_hash';

export const initialCodeFile = () => path.join(path.dirname(config.dbFile), 'codigo-inicial.txt');

/** Borra el hash y el archivo del código de versiones anteriores. No falla si no existen. */
export function clearInitialCode() {
  db.prepare('DELETE FROM meta WHERE key = ?').run(META_KEY);
  try {
    fs.rmSync(initialCodeFile(), { force: true });
  } catch (e) {
    console.warn(`[inicial] no se pudo borrar ${initialCodeFile()}: ${e.message}`);
  }
}
