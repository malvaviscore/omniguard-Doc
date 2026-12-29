// Cliente de comandos DESFire (EV1 nativo envuelto en APDU ISO 7816, CLA 0x90).
// Todo el cifrado/MAC ocurre aquí, en el servidor; el transporte (PC/SC, MQTT, tarjeta virtual) solo reenvía APDU.
// Nunca se registran claves ni APDU con material de claves: solo códigos de comando y estados.
import crypto from 'node:crypto';
import {
  KEY_TYPES, makeCipher, cmac, sessionKey, legacySessionKey, legacySend, legacyReceive, crc32, crc16, padTo, xor, rotl1, zeros,
  applyDesVersion,
} from './crypto.js';

export const CMD = {
  AUTH_LEGACY: 0x0a, AUTH_ISO: 0x1a, AUTH_AES: 0xaa, CHANGE_KEY_SETTINGS: 0x54, GET_KEY_SETTINGS: 0x45, CHANGE_KEY: 0xc4,
  SET_CONFIGURATION: 0x5c, GET_VERSION: 0x60, GET_CARD_UID: 0x51, CREATE_APP: 0xca, DELETE_APP: 0xda, GET_APP_IDS: 0x6a,
  SELECT_APP: 0x5a, FORMAT: 0xfc, GET_FILE_IDS: 0x6f, GET_FILE_SETTINGS: 0xf5, CREATE_STD_FILE: 0xcd, CREATE_BACKUP_FILE: 0xcb,
  DELETE_FILE: 0xdf, READ_DATA: 0xbd, WRITE_DATA: 0x3d, COMMIT: 0xc7, ABORT: 0xa7, MORE: 0xaf,
};

const SW_MSG = {
  0x0c: 'sin cambios', 0x0e: 'memoria insuficiente en la tarjeta', 0x1c: 'comando ilegal', 0x1e: 'error de integridad (CRC/MAC)',
  0x40: 'la clave no existe', 0x7e: 'largo de comando inválido', 0x9d: 'permiso denegado', 0x9e: 'parámetro inválido',
  0xa0: 'la aplicación no existe en la tarjeta', 0xae: 'error de autenticación (clave incorrecta)', 0xbe: 'fuera de límites',
  0xc1: 'error de integridad de la tarjeta', 0xca: 'comando abortado', 0xcd: 'tarjeta deshabilitada',
  0xce: 'se excedió la cantidad de aplicaciones', 0xde: 'ya existe (duplicado)', 0xee: 'error de memoria (EEPROM)',
  0xf0: 'el archivo no existe', 0xf1: 'error de archivo',
};

export class DesfireError extends Error {
  constructor(sw2, message) {
    super(message ?? `Error DESFire 0x${sw2.toString(16).padStart(2, '0')}: ${SW_MSG[sw2] ?? 'desconocido'}`);
    this.name = 'DesfireError';
    this.sw2 = sw2;
    this.code = `DESFIRE_${sw2.toString(16).padStart(2, '0').toUpperCase()}`;
  }
}

const AF = 0xaf;
const FRAME = 59; // bytes de datos por trama nativa (60 con el código de comando)

export class DesfireCard {
  /** transmit: async (Buffer apdu) => Buffer (respuesta con SW1 SW2 al final). */
  constructor(transmit) {
    this.transmit = transmit;
    this.sess = null;
    this.selectedAid = Buffer.alloc(3);
  }

  get authenticated() {
    return !!this.sess;
  }

  // ---------- capa APDU ----------
  async apdu(ins, payload = Buffer.alloc(0)) {
    const head = Buffer.from([0x90, ins, 0x00, 0x00]);
    const apdu = payload.length
      ? Buffer.concat([head, Buffer.from([payload.length]), payload, Buffer.from([0x00])])
      : Buffer.concat([head, Buffer.from([0x00])]);
    const r = Buffer.from(await this.transmit(apdu));
    if (r.length < 2) throw new DesfireError(0xff, 'Respuesta inválida de la tarjeta.');
    const sw1 = r[r.length - 2];
    const sw2 = r[r.length - 1];
    if (sw1 !== 0x91) {
      throw new DesfireError(sw2, `La tarjeta respondió con un estado inesperado (SW=${sw1.toString(16).padStart(2, '0')}${sw2.toString(16).padStart(2, '0')}). ¿Es una tarjeta DESFire?`);
    }
    return { sw2, data: r.subarray(0, r.length - 2) };
  }

  /** Envía un comando con fragmentación (0xAF) y lee todas las tramas de respuesta. */
  async exchange(cmd, payload = Buffer.alloc(0)) {
    let rest = payload.subarray(FRAME);
    let r = await this.apdu(cmd, payload.subarray(0, FRAME));
    while (rest.length) {
      if (r.sw2 !== AF) return { sw2: r.sw2, data: r.data };
      r = await this.apdu(AF, rest.subarray(0, FRAME));
      rest = rest.subarray(FRAME);
    }
    const parts = [r.data];
    while (r.sw2 === AF) {
      r = await this.apdu(AF);
      parts.push(r.data);
    }
    return { sw2: r.sw2, data: Buffer.concat(parts) };
  }

  // ---------- mensajería segura ----------
  /**
   * Ejecuta un comando respetando la sesión. opts:
   *  header: bytes en claro; data: carga útil; mode: 'plain'|'mac'|'full'|'raw' (raw = data ya cifrable con CRC y relleno)
   *  resp: 'cmac' (por defecto) | 'full' | 'none';  respLen: largo de datos esperado cuando resp='full'
   */
  async cmd(cmd, { header = Buffer.alloc(0), data = Buffer.alloc(0), mode = 'plain', resp = 'cmac', respLen = 0, endsSession = false } = {}) {
    const s = this.sess;
    let payload = Buffer.concat([header, data]);
    if (s?.scheme === 'new') {
      const c = s.c;
      const bs = c.block;
      const cb = Buffer.from([cmd]);
      if (mode === 'plain') {
        s.iv = cmac(c, s.iv, Buffer.concat([cb, header, data]));
      } else if (mode === 'mac') {
        const m = cmac(c, s.iv, Buffer.concat([cb, header, data]));
        s.iv = m;
        payload = Buffer.concat([header, data, m.subarray(0, 8)]);
      } else if (mode === 'full') {
        const enc = c.enc(padTo(Buffer.concat([data, crc32(Buffer.concat([cb, header, data]))]), bs), s.iv);
        s.iv = enc.subarray(enc.length - bs);
        payload = Buffer.concat([header, enc]);
      } else if (mode === 'raw') {
        const enc = c.enc(data, s.iv);
        s.iv = enc.subarray(enc.length - bs);
        payload = Buffer.concat([header, enc]);
      }
    } else if (s?.scheme === 'legacy') {
      if (mode === 'full') payload = Buffer.concat([header, legacySend(s.c, padTo(Buffer.concat([data, crc16(data)]), 8)).data]);
      else if (mode === 'raw') payload = Buffer.concat([header, legacySend(s.c, data).data]);
    }
    const r = await this.exchange(cmd, payload);
    if (r.sw2 !== 0x00) {
      this.sess = null;
      throw new DesfireError(r.sw2);
    }
    if (endsSession) {
      this.sess = null;
      return r.data;
    }
    if (s?.scheme !== 'new' || resp === 'none') return r.data;
    const c = s.c;
    const bs = c.block;
    if (resp === 'full') {
      if (r.data.length === 0 || r.data.length % bs) throw new DesfireError(0x1e, 'Respuesta cifrada inválida.');
      const dec = c.dec(r.data, s.iv);
      s.iv = r.data.subarray(r.data.length - bs);
      const body = dec.subarray(0, respLen);
      const crc = dec.subarray(respLen, respLen + 4);
      if (!crc.equals(crc32(Buffer.concat([body, Buffer.from([0])])))) throw new DesfireError(0x1e, 'CRC de la respuesta cifrada inválido.');
      return body;
    }
    // 'cmac': la tarjeta agrega 8 bytes de CMAC (también en modo plain, sesión AES/3K3DES)
    if (r.data.length < 8) throw new DesfireError(0x1e, 'Falta el CMAC en la respuesta.');
    const body = r.data.subarray(0, r.data.length - 8);
    const full = cmac(c, s.iv, Buffer.concat([body, Buffer.from([0x00])]));
    if (!full.subarray(0, 8).equals(r.data.subarray(r.data.length - 8))) throw new DesfireError(0x1e, 'CMAC de la respuesta inválido.');
    s.iv = full;
    return body;
  }

  // ---------- autenticación ----------
  /** keyType DES|2K3DES|3K3DES|AES; keyWire = Buffer en cable (ver KEY_TYPES). */
  async authenticate(keyNo, keyType, keyWire) {
    this.sess = null;
    const info = KEY_TYPES[keyType];
    const c = makeCipher(keyType, keyWire);
    const rl = info.rnd; // largo de RndA/RndB (16 para AES y 3K3DES ISO, 8 en modo heredado)
    const r1 = await this.apdu(info.auth, Buffer.from([keyNo]));
    if (r1.sw2 !== AF) throw new DesfireError(r1.sw2);
    const encB = r1.data;
    if (encB.length !== rl) throw new DesfireError(0xae, 'Respuesta de autenticación inválida.');
    const rndA = crypto.randomBytes(rl);
    let rndB;
    let token;
    let tokIv;
    if (info.legacy) {
      rndB = legacyReceive(c, encB, zeros(8)).data;
      const t = legacySend(c, Buffer.concat([rndA, rotl1(rndB)]), zeros(8));
      token = t.data;
      tokIv = t.iv;
    } else {
      rndB = c.dec(encB, zeros(info.block));
      token = c.enc(Buffer.concat([rndA, rotl1(rndB)]), encB.subarray(encB.length - info.block));
      tokIv = token.subarray(token.length - info.block);
    }
    const r2 = await this.apdu(AF, token);
    if (r2.sw2 !== 0x00) throw new DesfireError(r2.sw2);
    if (r2.data.length !== rl) throw new DesfireError(0xae, 'Respuesta de autenticación inválida.');
    const back = info.legacy ? legacyReceive(c, r2.data, tokIv).data : c.dec(r2.data, tokIv);
    if (!back.equals(rotl1(rndA))) throw new DesfireError(0xae, 'La tarjeta no se autenticó correctamente (RndA).');
    if (info.legacy) {
      const sk = legacySessionKey(keyType, keyWire, rndA, rndB);
      this.sess = { scheme: 'legacy', keyNo, keyType, c: makeCipher('2K3DES', sk), iv: zeros(8) };
    } else {
      const sk = sessionKey(keyType, rndA, rndB);
      this.sess = { scheme: 'new', keyNo, keyType, c: makeCipher(keyType, sk), iv: zeros(info.block) };
    }
  }

  // ---------- comandos ----------
  async getVersion() {
    this.sess = null;
    const r = await this.exchange(CMD.GET_VERSION);
    if (r.sw2 !== 0 || r.data.length < 28) throw new DesfireError(r.sw2, 'GetVersion falló: ¿es una tarjeta DESFire?');
    const d = r.data;
    return {
      hwVendor: d[0], hwType: d[1], hwSubtype: d[2], hwMajor: d[3], hwMinor: d[4], hwStorage: d[5], hwProtocol: d[6],
      swMajor: d[10], swMinor: d[11], storage: d[12], uid: Buffer.from(d.subarray(14, 21)).toString('hex').toUpperCase(),
      generation: d[3] >= 0x30 ? 'EV3' : d[3] >= 0x12 ? 'EV2' : d[3] >= 0x01 ? 'EV1' : 'D40',
      storageBytes: 2 ** (d[5] >> 1),
    };
  }

  async getCardUid() {
    if (this.sess?.scheme !== 'new') throw new DesfireError(0x9d, 'GetCardUID requiere autenticación AES/3K3DES.');
    const d = await this.cmd(CMD.GET_CARD_UID, { resp: 'full', respLen: 7 });
    return d.toString('hex').toUpperCase();
  }

  async selectApp(aidWire) {
    this.sess = null;
    const r = await this.exchange(CMD.SELECT_APP, aidWire);
    if (r.sw2 !== 0) throw new DesfireError(r.sw2);
    this.selectedAid = Buffer.from(aidWire);
  }

  async getAppIds() {
    const d = await this.cmd(CMD.GET_APP_IDS);
    const out = [];
    for (let i = 0; i + 3 <= d.length; i += 3) out.push(d.subarray(i, i + 3).toString('hex').toUpperCase());
    return out; // AID en orden de cable (hex)
  }

  /** ks1/ks2 = bytes de ajustes de clave (ver README). */
  async createApp(aidWire, ks1, ks2, isoFid = null, dfName = null) {
    const parts = [aidWire, Buffer.from([ks1, ks2])];
    if (isoFid != null) {
      const f = Buffer.alloc(2);
      f.writeUInt16LE(isoFid);
      parts.push(f);
      if (dfName) parts.push(Buffer.from(dfName, 'latin1'));
    }
    await this.cmd(CMD.CREATE_APP, { data: Buffer.concat(parts) });
  }

  async deleteApp(aidWire) {
    await this.cmd(CMD.DELETE_APP, { data: aidWire });
  }

  async getKeySettings() {
    const d = await this.cmd(CMD.GET_KEY_SETTINGS);
    return { settings: d[0], maxKeys: d[1] };
  }

  async changeKeySettings(settings) {
    await this.cmd(CMD.CHANGE_KEY_SETTINGS, { data: Buffer.from([settings]), mode: 'full' });
  }

  async setConfiguration(configByte) {
    await this.cmd(CMD.SET_CONFIGURATION, { header: Buffer.from([0x00]), data: Buffer.from([configByte]), mode: 'full' });
  }

  async format() {
    await this.cmd(CMD.FORMAT);
  }

  /**
   * Cambia la clave `keyNo`. newKey/oldKey = { type, key (cable), version }. oldKey solo hace falta si keyNo != clave de la sesión.
   * En el PICC (aplicación 000000) el tipo de la nueva clave se codifica en el número de clave (0x80 AES, 0x40 3K3DES).
   */
  async changeKey(keyNo, newKey, oldKey = null) {
    const s = this.sess;
    if (!s) throw new DesfireError(0xae, 'No hay sesión autenticada.');
    const isPicc = this.selectedAid.every((b) => b === 0);
    let keyNoByte = keyNo;
    if (isPicc) keyNoByte |= newKey.type === 'AES' ? 0x80 : newKey.type === '3K3DES' ? 0x40 : 0x00;
    let nk = newKey.key;
    if (newKey.type !== 'AES') nk = applyDesVersion(nk, newKey.version ?? 0);
    const same = keyNo === s.keyNo;
    let body = nk;
    if (!same) {
      if (!oldKey) throw new Error('Se requiere la clave anterior para cambiar una clave distinta de la autenticada.');
      let old = oldKey.key;
      if (old.length !== nk.length) old = Buffer.concat([old, zeros(Math.max(0, nk.length - old.length))]).subarray(0, nk.length);
      body = xor(nk, old);
    }
    if (newKey.type === 'AES') body = Buffer.concat([body, Buffer.from([newKey.version ?? 0])]);
    let crcs;
    if (s.scheme === 'new') {
      const crcIn = Buffer.concat([Buffer.from([CMD.CHANGE_KEY, keyNoByte]), body]);
      crcs = same ? crc32(crcIn) : Buffer.concat([crc32(crcIn), crc32(nk)]);
    } else {
      crcs = same ? crc16(body) : Buffer.concat([crc16(body), crc16(nk)]);
    }
    const bs = s.c.block;
    await this.cmd(CMD.CHANGE_KEY, {
      header: Buffer.from([keyNoByte]),
      data: padTo(Buffer.concat([body, crcs]), bs),
      mode: 'raw',
      endsSession: same,
    });
  }

  async getFileIds() {
    const d = await this.cmd(CMD.GET_FILE_IDS);
    return [...d];
  }

  async getFileSettings(fileNo) {
    const d = await this.cmd(CMD.GET_FILE_SETTINGS, { header: Buffer.from([fileNo]) });
    return { type: d[0], comm: d[1], access: d.subarray(2, 4), size: d[4] | (d[5] << 8) | (d[6] << 16) };
  }

  /** type: 'standard'|'backup'; comm: 0 plain | 1 mac | 3 full; access = {read,write,rw,change} (números de clave 0-13, 14 libre, 15 nunca). */
  async createFile(type, fileNo, comm, access, size) {
    const ar = Buffer.from([((access.rw & 15) << 4) | (access.change & 15), ((access.read & 15) << 4) | (access.write & 15)]);
    const sz = Buffer.from([size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff]);
    await this.cmd(type === 'backup' ? CMD.CREATE_BACKUP_FILE : CMD.CREATE_STD_FILE, {
      data: Buffer.concat([Buffer.from([fileNo, comm]), ar, sz]),
    });
  }

  async deleteFile(fileNo) {
    await this.cmd(CMD.DELETE_FILE, { data: Buffer.from([fileNo]) });
  }

  async writeData(fileNo, offset, data, comm) {
    const h = Buffer.from([fileNo, offset & 255, (offset >> 8) & 255, (offset >> 16) & 255, data.length & 255, (data.length >> 8) & 255, (data.length >> 16) & 255]);
    await this.cmd(CMD.WRITE_DATA, { header: h, data, mode: comm === 3 ? 'full' : comm === 1 ? 'mac' : 'plain' });
  }

  async readData(fileNo, offset, length, comm) {
    const h = Buffer.from([fileNo, offset & 255, (offset >> 8) & 255, (offset >> 16) & 255, length & 255, (length >> 8) & 255, (length >> 16) & 255]);
    return this.cmd(CMD.READ_DATA, { header: h, resp: comm === 3 ? 'full' : 'cmac', respLen: length });
  }

  async commit() {
    await this.cmd(CMD.COMMIT);
  }
}
