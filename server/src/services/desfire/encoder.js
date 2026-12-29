// Flujo de grabación (y revocación) de credenciales DESFire. Corre en el servidor; el transporte solo reenvía APDU.
// progress({ step, status: 'running'|'ok'|'error', message }) informa cada paso. Nunca se registran claves.
import { DesfireCard, DesfireError } from './card.js';
import { KEY_TYPES, diversifyAes, zeros } from './crypto.js';
import { LAYOUT_SIZE, decodeCardData } from './layout.js';

export class EncodeError extends Error {
  constructor(step, message, cause) {
    super(message);
    this.name = 'EncodeError';
    this.step = step;
    this.cause = cause;
  }
}

export const STEPS = {
  detect: 'Detectar tarjeta',
  version: 'Leer versión',
  'picc-auth': 'Autenticar clave PICC',
  'picc-key': 'Cambiar clave PICC',
  app: 'Aplicación',
  'app-auth': 'Autenticar aplicación',
  'app-keys': 'Cambiar claves de la aplicación',
  file: 'Archivo de datos',
  write: 'Escribir datos',
  verify: 'Verificar lectura',
  finalize: 'Configuración final de la tarjeta',
  revoke: 'Borrar aplicación',
};

const ZERO_AES = { type: 'AES', key: zeros(16), version: 0 };
const hex = (b) => Buffer.from(b).toString('hex').toUpperCase();

function friendly(e) {
  if (e instanceof EncodeError) return e.message;
  if (e instanceof DesfireError) return e.message;
  const m = String(e?.message ?? e);
  if (/timeout|tiempo/i.test(m)) return 'Tiempo de espera agotado: acerque la tarjeta al lector.';
  return m;
}

/** Clave efectiva de la ranura `n` (0 maestra, 1 lectura, 2 escritura): diversificada si el perfil lo indica. */
export function appKey(profile, n, uid) {
  const m = profile.master[n];
  if (!profile.diversify) return m;
  return { type: 'AES', key: diversifyAes(m.key, uid, profile.aidWire, profile.systemId), version: m.version };
}

/** Prueba candidatos de clave; devuelve el que autentica o null. Errores distintos de "clave incorrecta" se propagan. */
async function tryAuth(card, keyNo, candidates, beforeEach = null) {
  for (const cand of candidates) {
    if (beforeEach) await beforeEach();
    try {
      await card.authenticate(keyNo, cand.key.type, cand.key.key);
      return cand;
    } catch (e) {
      if (e instanceof DesfireError && (e.sw2 === 0xae || e.sw2 === 0x1e)) continue;
      throw e;
    }
  }
  return null;
}

function makeStepper(progress, signal) {
  return async (id, label, fn) => {
    if (signal?.aborted) throw new EncodeError(id, 'Operación cancelada.');
    progress?.({ step: id, status: 'running', message: label });
    try {
      const r = await fn();
      progress?.({ step: id, status: 'ok' });
      return r;
    } catch (e) {
      const msg = friendly(e);
      progress?.({ step: id, status: 'error', message: msg });
      throw e instanceof EncodeError ? e : new EncodeError(id, msg, e);
    }
  };
}

/** Candidatos de clave PICC en orden de prueba. history = perfiles anteriores (misma tarjeta, revisiones previas). */
function piccCandidates(profile, history) {
  const list = [];
  const push = (key, tag) => {
    if (!list.some((c) => c.key.type === key.type && c.key.key.equals(key.key))) list.push({ key, tag });
  };
  if (profile.changePiccKey) {
    push(profile.piccNew, 'target');
    for (const h of history) if (h.changePiccKey) push(h.piccNew, 'prior');
    push(profile.piccCurrent, 'initial');
  } else {
    push(profile.piccCurrent, 'target');
    for (const h of history) push(h.piccCurrent, 'prior');
  }
  // Valores de fábrica: toda DESFire nueva (EV1/EV2/EV3) trae clave maestra DES en ceros. Respaldo por si el perfil declara otro tipo.
  push({ type: 'DES', key: zeros(16), version: 0 } /* DES en cable: 8 bytes duplicados */, 'initial');
  push({ type: 'AES', key: zeros(16), version: 0 }, 'initial');
  return list;
}

async function authPicc(card, profile, history, step) {
  const cands = piccCandidates(profile, history);
  return step('picc-auth', 'Autenticando clave PICC', async () => {
    await card.selectApp(zeros(3));
    const m = await tryAuth(card, 0, cands, () => card.selectApp(zeros(3)));
    if (!m) throw new EncodeError('picc-auth', 'La clave maestra de la tarjeta no coincide con ninguna conocida (perfil actual, anteriores o de fábrica). Es una tarjeta de otro sistema o con otras claves. Si es una tarjeta nueva, revise en Configuración DESFire que «Tipo de la clave actual» sea DES (fábrica).');
    return m;
  });
}

/**
 * Graba una credencial. opts: { transport, profile (toEngineProfile), history (perfiles de motor anteriores), payload (Buffer 64),
 * progress, signal }. Devuelve { uid, atqa, sak, version, appCreated, piccKeyChanged, keysChanged, randomUidSet }.
 */
export async function burnCredential({ transport, profile, history = [], payload, progress, signal }) {
  const step = makeStepper(progress, signal);
  const card = new DesfireCard((a) => transport.transmit(a));
  const sameAidHistory = history.filter((h) => h.aid === profile.aid);
  const result = { appCreated: false, piccKeyChanged: false, keysChanged: false, randomUidSet: false };

  const det = await step('detect', 'Detectando tarjeta (acerque la tarjeta al lector)', () => transport.detect());
  result.atqa = det.atqa ?? null;
  result.sak = det.sak ?? null;
  const alreadyRandom = typeof det.uid === 'string' && det.uid.length === 8 && det.uid.startsWith('08');

  const ver = await step('version', 'Leyendo versión de la tarjeta', async () => {
    await card.selectApp(zeros(3));
    return card.getVersion();
  });
  result.version = { generation: ver.generation, storageBytes: ver.storageBytes };

  // --- PICC ---
  let matched = await authPicc(card, profile, history, step);
  if (profile.changePiccKey && matched.tag !== 'target') {
    await step('picc-key', 'Cambiando la clave maestra de la tarjeta (PICC)', async () => {
      await card.changeKey(0, profile.piccNew);
      await card.selectApp(zeros(3));
      await card.authenticate(0, profile.piccNew.type, profile.piccNew.key);
    });
    result.piccKeyChanged = true;
    matched = { key: profile.piccNew, tag: 'target' };
  }
  // UID real (necesario para diversificar; con UID aleatorio solo se obtiene autenticado).
  let uid = Buffer.from(ver.uid, 'hex');
  if (card.sess?.scheme === 'new') {
    try {
      uid = Buffer.from(await card.getCardUid(), 'hex');
    } catch {
      /* se usa el UID de GetVersion */
    }
    // GetCardUID no cambia el estado de la sesión de forma incompatible; si falló, volvemos a autenticar.
    if (!card.sess) await card.authenticate(0, matched.key.type, matched.key.key);
  }
  result.uid = hex(uid);

  // --- Aplicación ---
  const aidHex = hex(profile.aidWire);
  const created = await step('app', 'Preparando la aplicación', async () => {
    const ids = await card.getAppIds();
    if (ids.includes(aidHex)) return false;
    await card.createApp(profile.aidWire, profile.appKs[0], profile.appKs[1], profile.isoFid, profile.dfName);
    return true;
  });
  result.appCreated = created;

  const targetKeys = [0, 1, 2].map((n) => appKey(profile, n, uid));
  const priorKeys = (h) => [0, 1, 2].map((n) => appKey(h, n, uid));
  const appCands = [{ key: targetKeys[0], tag: 'target' }];
  for (const h of sameAidHistory) appCands.push({ key: priorKeys(h)[0], tag: 'prior', h });
  appCands.push({ key: ZERO_AES, tag: 'initial' });
  const dedup = appCands.filter((c, i) => appCands.findIndex((d) => d.key.key.equals(c.key.key)) === i);

  const appMatched = await step('app-auth', 'Autenticando la aplicación', async () => {
    await card.selectApp(profile.aidWire);
    const m = await tryAuth(card, 0, dedup, () => card.selectApp(profile.aidWire));
    if (!m) throw new EncodeError('app-auth', 'La clave maestra de la aplicación no coincide: la tarjeta fue grabada con otras claves o por otro sistema.');
    return m;
  });

  if (appMatched.tag !== 'target') {
    await step('app-keys', 'Cambiando las claves de la aplicación', async () => {
      const olds = appMatched.tag === 'initial' ? [ZERO_AES, ZERO_AES, ZERO_AES] : priorKeys(appMatched.h);
      for (const n of [1, 2]) await card.changeKey(n, targetKeys[n], olds[n]);
      await card.changeKey(0, targetKeys[0]);
      await card.selectApp(profile.aidWire);
      await card.authenticate(0, 'AES', targetKeys[0].key);
    });
    result.keysChanged = true;
  }

  // --- Archivo ---
  const f = profile.file;
  await step('file', 'Preparando el archivo de datos', async () => {
    const ids = await card.getFileIds();
    if (ids.includes(f.no)) {
      const st = await card.getFileSettings(f.no);
      if (st.size === payload.length && st.comm === f.comm && st.type === (f.type === 'backup' ? 1 : 0)) return;
      await card.deleteFile(f.no);
    }
    await card.createFile(f.type, f.no, f.comm, f.access, payload.length);
  });

  await step('write', 'Escribiendo los datos', async () => {
    await card.authenticate(f.access.write, 'AES', targetKeys[f.access.write].key);
    await card.writeData(f.no, 0, payload, f.comm);
    if (f.type === 'backup') await card.commit();
  });

  await step('verify', 'Verificando la lectura', async () => {
    await card.selectApp(profile.aidWire);
    await card.authenticate(f.access.read, 'AES', targetKeys[f.access.read].key);
    const back = await card.readData(f.no, 0, payload.length, f.comm);
    if (!back.equals(payload)) throw new EncodeError('verify', 'Los datos leídos no coinciden con los grabados.');
    decodeCardData(back);
  });

  // --- Ajustes finales del PICC (UID aleatorio y ajustes de clave) ---
  const needRandom = profile.randomUid && !alreadyRandom;
  await step('finalize', 'Aplicando la configuración final del PICC', async () => {
    await card.selectApp(zeros(3));
    const tgt = profile.changePiccKey ? profile.piccNew : matched.key;
    await card.authenticate(0, tgt.type, tgt.key);
    if (needRandom) {
      if (card.sess.scheme !== 'new') throw new EncodeError('finalize', 'El UID aleatorio requiere una clave PICC AES.');
      await card.setConfiguration(0x02);
      result.randomUidSet = true;
    }
    let cur = null;
    if (card.sess.scheme === 'new') cur = (await card.getKeySettings()).settings & 0x0f;
    if (cur !== profile.piccSettingsByte) {
      try {
        await card.changeKeySettings(profile.piccSettingsByte);
      } catch (e) {
        throw new EncodeError('finalize', `No se pudieron aplicar los ajustes de clave del PICC (${friendly(e)}). Puede estar bloqueada la modificación de la configuración.`, e);
      }
    }
  });

  return result;
}

/** Borra la aplicación de la credencial en la tarjeta (revocación física). */
export async function revokeOnCard({ transport, profile, history = [], progress, signal }) {
  const step = makeStepper(progress, signal);
  const card = new DesfireCard((a) => transport.transmit(a));
  const det = await step('detect', 'Detectando tarjeta (acerque la tarjeta al lector)', () => transport.detect());
  await step('version', 'Leyendo versión de la tarjeta', async () => {
    await card.selectApp(zeros(3));
    return card.getVersion();
  });
  await authPicc(card, profile, history, step);
  const deleted = await step('revoke', 'Borrando la aplicación de la tarjeta', async () => {
    const ids = await card.getAppIds();
    const aid = hex(profile.aidWire);
    if (!ids.includes(aid)) return false;
    await card.deleteApp(profile.aidWire);
    return true;
  });
  return { uid: det.uid, deleted };
}

export { KEY_TYPES };
