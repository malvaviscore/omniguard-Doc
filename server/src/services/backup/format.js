// Formato de respaldo cifrado (.ogbak). Se escribe y se lee por flujo, sin cargar el contenido completo en memoria.
//
//   "OGBAK\0\0\1" | uint32 largo | cabecera JSON | bloques...
//   bloque: uint32 largo | uint8 último | texto cifrado | etiqueta (16)
//
// El contenido cifrado es el gzip de las entradas: uint16 largo de ruta | ruta | uint64 tamaño | datos | SHA-256 (32);
// termina con un largo de ruta 0. Cada bloque (1 MiB) se cifra con AES-256-GCM, nonce = contador, y como datos
// autenticados: hash de la cabecera + índice + marca de último bloque (truncar, reordenar o alterar se detecta).
// Clave maestra = scrypt(contraseña, sal); por archivo, subclave HKDF con una sal propia.
import fs from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const MAGIC = Buffer.from('OGBAK\0\0\u0001', 'latin1');
export const CHUNK = 1024 * 1024;
export const SCRYPT = { N: 2 ** 17, r: 8, p: 1 };
const MAX_HEADER = 64 * 1024;
const TAG = 16;
const BAD_MESSAGE = 'Contraseña incorrecta o archivo de respaldo dañado.';

export class BackupError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const damaged = () => new BackupError('DAMAGED', BAD_MESSAGE);

const scryptAsync = (password, salt, { N, r, p }) =>
  new Promise((resolve, reject) =>
    crypto.scrypt(password, salt, 32, { N, r, p, maxmem: 256 * N * r }, (e, k) => (e ? reject(e) : resolve(k)))
  );

/** Límites para los parámetros leídos de un archivo (evita que pida memoria o tiempo desmedidos). */
export function checkKdf(kdf) {
  const { N, r, p, salt } = kdf ?? {};
  const ok = Number.isInteger(N) && N >= 2 ** 14 && N <= 2 ** 20 && (N & (N - 1)) === 0 &&
    Number.isInteger(r) && r >= 1 && r <= 16 && Number.isInteger(p) && p >= 1 && p <= 4 &&
    128 * N * r <= 512 * 1024 * 1024 && typeof salt === 'string' && salt.length >= 16 && salt.length <= 128;
  if (!ok) throw new BackupError('DAMAGED', 'Los parámetros de cifrado del archivo no son válidos.');
  return { N, r, p, salt };
}

export const deriveMasterKey = (password, kdf) => {
  const k = checkKdf(kdf);
  return scryptAsync(String(password).normalize('NFKC'), Buffer.from(k.salt, 'base64'), k);
};

export const newKdf = () => ({ ...SCRYPT, salt: crypto.randomBytes(16).toString('base64') });

const fileKey = (master, salt) => Buffer.from(crypto.hkdfSync('sha256', master, salt, 'omniguard-backup-v1', 32));
const nonceOf = (i) => {
  const n = Buffer.alloc(12);
  n.writeBigUInt64BE(BigInt(i), 4);
  return n;
};
const aadOf = (headerHash, i, last) => {
  const b = Buffer.alloc(9);
  b.writeBigUInt64BE(BigInt(i), 0);
  b[8] = last ? 1 : 0;
  return Buffer.concat([headerHash, b]);
};

// ---------------- escritura ----------------

/** Entradas en claro. `entries`: { name, size, file } o { name, data: Buffer }. */
async function* plainEntries(entries) {
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const size = e.data ? e.data.length : e.size;
    const head = Buffer.alloc(2 + name.length + 8);
    head.writeUInt16BE(name.length, 0);
    name.copy(head, 2);
    head.writeBigUInt64BE(BigInt(size), 2 + name.length);
    yield head;
    const hash = crypto.createHash('sha256');
    if (e.data) {
      hash.update(e.data);
      yield e.data;
    } else {
      let left = size;
      if (left > 0) {
        for await (const c of fs.createReadStream(e.file, { start: 0, end: size - 1 })) {
          left -= c.length;
          hash.update(c);
          yield c;
        }
      }
      if (left !== 0) throw new BackupError('SOURCE_CHANGED', `El archivo ${e.name} cambió mientras se respaldaba.`);
    }
    yield hash.digest();
  }
  yield Buffer.alloc(2);
}

function encryptor(prefix, key, headerHash) {
  return async function* (source) {
    yield prefix;
    let buf = [];
    let len = 0;
    let index = 0;
    const seal = (plain, last) => {
      const c = crypto.createCipheriv('aes-256-gcm', key, nonceOf(index));
      c.setAAD(aadOf(headerHash, index, last));
      index++;
      const enc = Buffer.concat([c.update(plain), c.final()]);
      const head = Buffer.alloc(5);
      head.writeUInt32BE(enc.length, 0);
      head[4] = last ? 1 : 0;
      return Buffer.concat([head, enc, c.getAuthTag()]);
    };
    for await (const chunk of source) {
      buf.push(chunk);
      len += chunk.length;
      // Se sella un bloque solo si queda algo detrás: el último se marca al terminar.
      while (len > CHUNK) {
        const all = Buffer.concat(buf);
        yield seal(all.subarray(0, CHUNK), false);
        buf = [all.subarray(CHUNK)];
        len = all.length - CHUNK;
      }
    }
    yield seal(Buffer.concat(buf), true);
  };
}

/** Escribe el respaldo en `file` (no debe existir). `kdf` acompaña a la clave maestra ya derivada. */
export async function writeBackup(file, { masterKey, kdf, meta = {}, entries }) {
  const fileSalt = crypto.randomBytes(16);
  const header = Buffer.from(JSON.stringify({ ...meta, v: 1, kdf: checkKdf(kdf), salt: fileSalt.toString('base64'), chunk: CHUNK }), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(header.length, 0);
  const prefix = Buffer.concat([MAGIC, len, header]);
  const headerHash = crypto.createHash('sha256').update(prefix).digest();
  await pipeline(
    Readable.from(plainEntries(entries)),
    zlib.createGzip(),
    encryptor(prefix, fileKey(masterKey, fileSalt), headerHash),
    fs.createWriteStream(file, { flags: 'wx', mode: 0o600 })
  );
}

// ---------------- lectura ----------------

async function readExact(fh, n, pos) {
  const b = Buffer.alloc(n);
  let got = 0;
  while (got < n) {
    const { bytesRead } = await fh.read(b, got, n - got, pos + got);
    if (!bytesRead) throw damaged(); // truncado
    got += bytesRead;
  }
  return b;
}

async function readPrefix(fh) {
  const magic = await readExact(fh, MAGIC.length, 0).catch(() => null);
  if (!magic || !magic.equals(MAGIC)) throw new BackupError('NOT_BACKUP', 'El archivo no es un respaldo de OmniGuard.');
  const lb = await readExact(fh, 4, MAGIC.length);
  const n = lb.readUInt32BE(0);
  if (n < 2 || n > MAX_HEADER) throw damaged();
  const json = await readExact(fh, n, MAGIC.length + 4);
  let header;
  try {
    header = JSON.parse(json.toString('utf8'));
  } catch {
    throw damaged();
  }
  if (header?.v !== 1) throw new BackupError('VERSION', 'El formato de este respaldo no es compatible con esta versión.');
  const prefix = Buffer.concat([magic, lb, json]);
  return { header, offset: prefix.length, headerHash: crypto.createHash('sha256').update(prefix).digest() };
}

/** Cabecera sin descifrar (fecha, versión, tipo). No está autenticada hasta leer el contenido. */
export async function readHeader(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    return (await readPrefix(fh)).header;
  } finally {
    await fh.close();
  }
}

async function* decryptChunks(fh, offset, key, headerHash) {
  const size = (await fh.stat()).size;
  let pos = offset;
  for (let index = 0; ; index++) {
    const head = await readExact(fh, 5, pos);
    const n = head.readUInt32BE(0);
    const last = head[4] === 1;
    if (n > CHUNK || head[4] > 1) throw damaged();
    const body = await readExact(fh, n + TAG, pos + 5);
    pos += 5 + n + TAG;
    let plain;
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', key, nonceOf(index), { authTagLength: TAG });
      d.setAAD(aadOf(headerHash, index, last));
      d.setAuthTag(body.subarray(n));
      plain = Buffer.concat([d.update(body.subarray(0, n)), d.final()]);
    } catch {
      throw damaged();
    }
    yield plain;
    if (last) {
      if (pos !== size) throw damaged(); // datos agregados
      return;
    }
  }
}

/** Lector de un flujo por cantidades exactas. */
function byteReader(source) {
  const it = source[Symbol.asyncIterator]();
  let cur = Buffer.alloc(0);
  async function* pieces(n) {
    let left = n;
    while (left > 0) {
      if (!cur.length) {
        const { value, done } = await it.next();
        if (done) throw damaged();
        cur = value;
      }
      const take = cur.subarray(0, left);
      cur = cur.subarray(take.length);
      left -= take.length;
      yield take;
    }
  }
  return {
    pieces,
    async read(n) {
      const out = [];
      for await (const p of pieces(n)) out.push(p);
      return Buffer.concat(out);
    },
    async atEnd() {
      while (!cur.length) {
        const { value, done } = await it.next();
        if (done) return true;
        cur = value;
      }
      return false;
    },
  };
}

/**
 * Descifra y comprueba el respaldo completo. Con `onEntry(name, size, chunks)` entrega cada entrada (debe consumir
 * `chunks` por completo); sin él solo verifica. Se necesita `password` o `masterKey`.
 * Devuelve { header, entries: [{ name, size }] }.
 */
export async function readBackup(file, { password, masterKey, onEntry } = {}) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { header, offset, headerHash } = await readPrefix(fh);
    const master = masterKey ?? (await deriveMasterKey(password, header.kdf));
    const key = fileKey(master, Buffer.from(String(header.salt ?? ''), 'base64'));
    const entries = [];
    const gunzip = zlib.createGunzip();
    let failure = null;
    const feeding = pipeline(Readable.from(decryptChunks(fh, offset, key, headerHash)), gunzip).catch((e) => {
      failure = e;
    });
    try {
      const r = byteReader(gunzip);
      for (;;) {
        const n = (await r.read(2)).readUInt16BE(0);
        if (n === 0) break;
        const name = (await r.read(n)).toString('utf8');
        const size = Number((await r.read(8)).readBigUInt64BE(0));
        if (!Number.isSafeInteger(size)) throw damaged();
        const hash = crypto.createHash('sha256');
        const chunks = (async function* () {
          for await (const p of r.pieces(size)) {
            hash.update(p);
            yield p;
          }
        })();
        if (onEntry) await onEntry(name, size, chunks);
        else for await (const _ of chunks) void _; // eslint-disable-line no-unused-vars
        if (!(await r.read(32)).equals(hash.digest())) throw damaged();
        entries.push({ name, size });
      }
      if (!(await r.atEnd())) throw damaged();
      await feeding;
      if (failure) throw failure;
    } catch (e) {
      gunzip.destroy();
      await feeding;
      if (failure instanceof BackupError) throw failure;
      if (e instanceof BackupError || (e.code && !/^(Z_|ERR_STREAM)/.test(e.code))) throw e;
      throw damaged();
    }
    return { header, entries };
  } finally {
    await fh.close();
  }
}

/** Escritura de una entrada a disco (para restaurar). El archivo no debe existir. */
export const writeEntry = (chunks, target) => pipeline(Readable.from(chunks), fs.createWriteStream(target, { flags: 'wx', mode: 0o600 }));
