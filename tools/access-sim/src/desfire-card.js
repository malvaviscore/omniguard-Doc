// Tarjeta DESFire virtual (estilo EV2/EV3 usada en modo EV1) para el simulador de acceso.
// Implementa el lado tarjeta de los comandos nativos (envueltos en APDU 0x90) con criptografía real:
// autenticación DES/2K3DES (0x0A), 3K3DES (0x1A) y AES (0xAA), mensajería segura EV1 (CMAC, IV encadenado, CRC32),
// aplicaciones, claves, archivos estándar/backup y UID aleatorio. No comparte código con el servidor
// (la criptografía está copiada a propósito: el simulador es una herramienta independiente).
// El estado persiste en JSON (incluye las claves de la propia tarjeta; la interfaz nunca las muestra).
import crypto from 'node:crypto';
import zlib from 'node:zlib';

// ---------- criptografía (copia independiente) ----------
const zeros = (n) => Buffer.alloc(n);
const xor = (a, b) => Buffer.from(a.map((x, i) => x ^ b[i]));
const rotl1 = (b) => Buffer.concat([b.subarray(1), b.subarray(0, 1)]);
const pad = (b, n) => (b.length % n ? Buffer.concat([b, zeros(n - (b.length % n))]) : b);
const crc32 = (b) => {
  const o = Buffer.alloc(4);
  o.writeUInt32LE((zlib.crc32(b) ^ 0xffffffff) >>> 0);
  return o;
};
const crc16 = (buf) => {
  let crc = 0x6363;
  for (const b of buf) {
    let ch = (b ^ (crc & 0xff)) & 0xff;
    ch = (ch ^ (ch << 4)) & 0xff;
    crc = ((crc >> 8) ^ (ch << 8) ^ (ch << 3) ^ (ch >> 4)) & 0xffff;
  }
  const o = Buffer.alloc(2);
  o.writeUInt16LE(crc);
  return o;
};
// rnd = largo de RndA/RndB; block = bloque del cifrador
const TYPES = {
  DES: { rnd: 8, auth: 0x0a, legacy: true },
  '2K3DES': { rnd: 8, auth: 0x0a, legacy: true },
  '3K3DES': { rnd: 16, auth: 0x1a },
  AES: { rnd: 16, auth: 0xaa },
};

function mkCipher(type, key) {
  const run = (alg, k, iv, d, e) => {
    const c = e ? crypto.createCipheriv(alg, k, iv) : crypto.createDecipheriv(alg, k, iv);
    c.setAutoPadding(false);
    return Buffer.concat([c.update(d), c.final()]);
  };
  if (type === 'AES') {
    return { block: 16, enc: (d, iv) => run('aes-128-cbc', key, iv, d, true), dec: (d, iv) => run('aes-128-cbc', key, iv, d, false), ecbEnc: (d) => run('aes-128-ecb', key, null, d, true), _s: null };
  }
  const k = key.length === 24 ? key : Buffer.concat([key, key.subarray(0, 8)]);
  return { block: 8, enc: (d, iv) => run('des-ede3-cbc', k, iv, d, true), dec: (d, iv) => run('des-ede3-cbc', k, iv, d, false), ecbEnc: (d) => run('des-ede3', k, null, d, true), _s: null };
}
function dbl(b) {
  const o = Buffer.alloc(b.length);
  let carry = 0;
  for (let i = b.length - 1; i >= 0; i--) {
    o[i] = ((b[i] << 1) | carry) & 0xff;
    carry = (b[i] & 0x80) >> 7;
  }
  if (b[0] & 0x80) o[b.length - 1] ^= b.length === 16 ? 0x87 : 0x1b;
  return o;
}
function cmac(c, iv, msg) {
  const bs = c.block;
  if (!c._s) {
    const k1 = dbl(c.ecbEnc(zeros(bs)));
    c._s = [k1, dbl(k1)];
  }
  const complete = msg.length > 0 && msg.length % bs === 0;
  const n = Math.max(1, Math.ceil(msg.length / bs));
  let last = msg.subarray((n - 1) * bs);
  if (complete) last = xor(last, c._s[0]);
  else {
    const p = zeros(bs);
    last.copy(p);
    p[last.length] = 0x80;
    last = xor(p, c._s[1]);
  }
  const out = c.enc(Buffer.concat([msg.subarray(0, (n - 1) * bs), last]), iv);
  return out.subarray(out.length - bs);
}
// Lado tarjeta heredado: usa "cifrar" (el lector usa "descifrar").
function legacySend(c, data, iv) {
  const out = [];
  let prev = iv;
  for (let i = 0; i < data.length; i += 8) {
    prev = c.ecbEnc(xor(data.subarray(i, i + 8), prev));
    out.push(prev);
  }
  return { data: Buffer.concat(out), iv: prev };
}
function legacyRecv(c, data, iv) {
  const out = [];
  let prev = iv;
  for (let i = 0; i < data.length; i += 8) {
    const blk = data.subarray(i, i + 8);
    out.push(xor(c.ecbEnc(blk), prev));
    prev = blk;
  }
  return { data: Buffer.concat(out), iv: prev };
}
function sessKey(type, A, B, keyWire) {
  if (type === 'AES') return Buffer.concat([A.subarray(0, 4), B.subarray(0, 4), A.subarray(12, 16), B.subarray(12, 16)]);
  if (type === '3K3DES') return Buffer.concat([A.subarray(0, 4), B.subarray(0, 4), A.subarray(6, 10), B.subarray(6, 10), A.subarray(12, 16), B.subarray(12, 16)]);
  const same = keyWire.subarray(0, 8).every((b, i) => (b & 0xfe) === (keyWire[8 + i] & 0xfe));
  if (type === 'DES' || same) {
    const h = Buffer.concat([A.subarray(0, 4), B.subarray(0, 4)]);
    return Buffer.concat([h, h]);
  }
  return Buffer.concat([A.subarray(0, 4), B.subarray(0, 4), A.subarray(4, 8), B.subarray(4, 8)]);
}

const AF = 0xaf;
const FRAME = 59;
const OK = 0x00;
const E = { ILLEGAL: 0x1c, INTEGRITY: 0x1e, NO_KEY: 0x40, LENGTH: 0x7e, PERM: 0x9d, PARAM: 0x9e, APP_NF: 0xa0, AUTH: 0xae, BOUNDARY: 0xbe, DUP: 0xde, FILE_NF: 0xf0, ABORT: 0xca };

const aidKey = (b) => Buffer.from(b).toString('hex').toUpperCase();

export class VirtualDesfireCard {
  /** state opcional (JSON persistido). */
  constructor(state = null) {
    this.s = state ?? VirtualDesfireCard.blank();
    this.onChange = null;
    this.resetSession();
  }

  static blank(name = 'Tarjeta en blanco') {
    return {
      id: crypto.randomBytes(6).toString('hex'),
      name,
      uid: Buffer.concat([Buffer.from([0x04]), crypto.randomBytes(6)]).toString('hex').toUpperCase(),
      randomUid: false,
      picc: { type: 'DES', key: '00'.repeat(16), settings: 0x0f },
      apps: {},
    };
  }

  get id() {
    return this.s.id;
  }

  changed() {
    this.onChange?.(this);
  }

  resetSession() {
    this.sel = '000000';
    this.sess = null;
    this.auth = null;
    this.inbound = null;
    this.outbound = null;
  }

  /** Activación en el campo del lector (ISO 14443-3). Con UID aleatorio devuelve 08 + 3 bytes al azar. */
  activate() {
    this.resetSession();
    const uid = this.s.randomUid ? Buffer.concat([Buffer.from([0x08]), crypto.randomBytes(3)]).toString('hex').toUpperCase() : this.s.uid;
    return { uid, atqa: '4403', sak: '20' };
  }

  /** Resumen para la interfaz (sin claves). */
  summary() {
    return {
      id: this.s.id, name: this.s.name, uid: this.s.uid, randomUid: this.s.randomUid, piccKeyType: this.s.picc.type,
      apps: Object.entries(this.s.apps).map(([aid, a]) => ({
        aid, keys: a.keys.length, files: Object.entries(a.files).map(([n, f]) => ({ file: Number(n), type: f.type, comm: f.comm, size: f.size })),
      })),
    };
  }

  // ---------- APDU ----------
  transmit(apdu) {
    apdu = Buffer.from(apdu);
    if (apdu.length < 5 || apdu[0] !== 0x90) return Buffer.from([0x6e, 0x00]);
    const ins = apdu[1];
    const lc = apdu.length > 5 ? apdu[4] : 0;
    const data = lc ? apdu.subarray(5, 5 + lc) : Buffer.alloc(0);
    let r;
    try {
      r = this.dispatch(ins, data);
    } catch (e) {
      r = { sw2: E.ILLEGAL, data: Buffer.alloc(0) };
      this.sess = null;
      this.lastError = e.message;
    }
    return this.frame(r);
  }

  frame(r) {
    if (r.sw2 === OK && r.data.length > FRAME) {
      this.outbound = r.data.subarray(FRAME);
      return Buffer.concat([r.data.subarray(0, FRAME), Buffer.from([0x91, AF])]);
    }
    return Buffer.concat([r.data, Buffer.from([0x91, r.sw2])]);
  }

  dispatch(ins, data) {
    if (ins === AF) {
      if (this.auth) return this.authStep2(data);
      if (this.inbound) {
        this.inbound.parts.push(data);
        const all = Buffer.concat(this.inbound.parts);
        if (all.length < this.expected(this.inbound.ins, all)) return { sw2: AF, data: Buffer.alloc(0) };
        const { ins: i } = this.inbound;
        this.inbound = null;
        return this.run(i, all);
      }
      if (this.outbound) {
        const chunk = this.outbound.subarray(0, FRAME);
        this.outbound = this.outbound.length > FRAME ? this.outbound.subarray(FRAME) : null;
        return { sw2: this.outbound ? AF : OK, data: chunk };
      }
      return { sw2: E.ABORT, data: Buffer.alloc(0) };
    }
    this.inbound = null;
    this.outbound = null;
    if (ins !== 0x0a && ins !== 0x1a && ins !== 0xaa) this.auth = null;
    if (data.length < this.expected(ins, data)) {
      this.inbound = { ins, parts: [data] };
      return { sw2: AF, data: Buffer.alloc(0) };
    }
    return this.run(ins, data);
  }

  /** Para WriteData con datos fragmentados: largo total esperado del comando. */
  expected(ins, data) {
    if (ins !== 0x3d || data.length < 7) return 0;
    const len = data[4] | (data[5] << 8) | (data[6] << 16);
    const f = this.file(data[0]);
    const bs = this.sess?.c?.block ?? 16;
    const comm = f?.comm ?? 0;
    return 7 + (this.sess?.scheme === 'new' ? (comm === 3 ? Math.ceil((len + 4) / bs) * bs : comm === 1 ? len + 8 : len) : len);
  }

  // ---------- helpers de estado ----------
  get app() {
    return this.sel === '000000' ? null : this.s.apps[this.sel];
  }

  file(n) {
    return this.app?.files[n];
  }

  keyOf(keyNo) {
    if (this.sel === '000000') return keyNo === 0 ? this.s.picc : null;
    return this.app?.keys[keyNo] ?? null;
  }

  isPicc() {
    return this.sel === '000000';
  }

  /** ajustes de clave vigentes (PICC o aplicación) */
  ks() {
    return this.isPicc() ? this.s.picc.settings : this.app.ks1;
  }

  needAuth(keyNo = 0) {
    return this.sess && this.sess.keyNo === keyNo;
  }

  // ---------- mensajería segura (lado tarjeta) ----------
  /** Devuelve { header, data } ya verificados/descifrados. hdrLen = bytes en claro al inicio. dataLen = largo real si se conoce. */
  inCmd(ins, payload, { hdrLen = 0, mode = 'plain', dataLen = null }) {
    const s = this.sess;
    if (s?.scheme !== 'new') return { header: payload.subarray(0, hdrLen), data: payload.subarray(hdrLen) };
    const c = s.c;
    const bs = c.block;
    const cb = Buffer.from([ins]);
    const header = payload.subarray(0, hdrLen);
    let data = payload.subarray(hdrLen);
    if (mode === 'plain') {
      s.iv = cmac(c, s.iv, Buffer.concat([cb, header, data]));
    } else if (mode === 'mac') {
      const mac = data.subarray(data.length - 8);
      data = data.subarray(0, data.length - 8);
      const full = cmac(c, s.iv, Buffer.concat([cb, header, data]));
      if (!full.subarray(0, 8).equals(mac)) throw Object.assign(new Error('MAC'), { sw2: E.INTEGRITY });
      s.iv = full;
    } else if (mode === 'full') {
      const dec = c.dec(data, s.iv);
      s.iv = data.subarray(data.length - bs);
      const n = dataLen ?? dec.length - 4;
      const body = dec.subarray(0, n);
      if (!dec.subarray(n, n + 4).equals(crc32(Buffer.concat([cb, header, body])))) throw Object.assign(new Error('CRC'), { sw2: E.INTEGRITY });
      data = body;
    }
    return { header, data };
  }

  out(data, mode = 'cmac') {
    const s = this.sess;
    if (s?.scheme !== 'new') return { sw2: OK, data };
    const c = s.c;
    if (mode === 'full') {
      const enc = c.enc(pad(Buffer.concat([data, crc32(Buffer.concat([data, Buffer.from([0])]))]), c.block), s.iv);
      s.iv = enc.subarray(enc.length - c.block);
      return { sw2: OK, data: enc };
    }
    const full = cmac(c, s.iv, Buffer.concat([data, Buffer.from([0])]));
    s.iv = full;
    return { sw2: OK, data: Buffer.concat([data, full.subarray(0, 8)]) };
  }

  err(sw2) {
    this.sess = null; // un error invalida la sesión (como una tarjeta real)
    return { sw2, data: Buffer.alloc(0) };
  }

  // ---------- comandos ----------
  run(ins, p) {
    try {
      return this.exec(ins, p);
    } catch (e) {
      if (e.sw2) return this.err(e.sw2);
      throw e;
    }
  }

  exec(ins, p) {
    switch (ins) {
      case 0x0a: case 0x1a: case 0xaa: return this.authStep1(ins, p);
      case 0x60: return this.getVersion();
      case 0x5a: return this.selectApp(p);
      case 0x51: return this.getCardUid();
      case 0x6a: return this.getAppIds(p);
      case 0xca: return this.createApp(p);
      case 0xda: return this.deleteApp(p);
      case 0x45: return this.getKeySettings(p);
      case 0x54: return this.changeKeySettings(p);
      case 0xc4: return this.changeKey(p);
      case 0x5c: return this.setConfiguration(p);
      case 0xfc: return this.format(p);
      case 0x6f: return this.getFileIds(p);
      case 0xf5: return this.getFileSettings(p);
      case 0xcd: case 0xcb: return this.createFile(ins, p);
      case 0xdf: return this.deleteFile(p);
      case 0x3d: return this.writeData(p);
      case 0xbd: return this.readData(p);
      case 0xc7: return this.commit(p);
      case 0xa7: return this.abort(p);
      default: return { sw2: E.ILLEGAL, data: Buffer.alloc(0) };
    }
  }

  authStep1(ins, p) {
    const keyNo = p[0];
    const k = this.keyOf(keyNo);
    if (!k) return { sw2: E.NO_KEY, data: Buffer.alloc(0) };
    const t = TYPES[k.type];
    if (t.auth !== ins && !(ins === 0x1a && k.type === '2K3DES')) return { sw2: E.AUTH, data: Buffer.alloc(0) };
    const c = mkCipher(k.type, Buffer.from(k.key, 'hex'));
    const rndB = crypto.randomBytes(t.rnd);
    this.sess = null;
    this.auth = { keyNo, type: k.type, c, rndB, wire: Buffer.from(k.key, 'hex'), legacy: !!t.legacy };
    const encB = t.legacy ? legacySend(c, rndB, zeros(8)).data : c.enc(rndB, zeros(c.block));
    this.auth.encB = encB;
    return { sw2: AF, data: encB };
  }

  authStep2(token) {
    const a = this.auth;
    this.auth = null;
    const rl = a.rndB.length;
    if (token.length !== 2 * rl) return { sw2: E.LENGTH, data: Buffer.alloc(0) };
    let dec;
    let tokIv;
    if (a.legacy) {
      dec = legacyRecv(a.c, token, zeros(8)).data;
      tokIv = token.subarray(token.length - 8);
    } else {
      dec = a.c.dec(token, a.encB.subarray(a.encB.length - a.c.block));
      tokIv = token.subarray(token.length - a.c.block);
    }
    const rndA = dec.subarray(0, rl);
    if (!dec.subarray(rl).equals(rotl1(a.rndB))) return { sw2: E.AUTH, data: Buffer.alloc(0) };
    const resp = a.legacy ? legacySend(a.c, rotl1(rndA), tokIv).data : a.c.enc(rotl1(rndA), tokIv);
    const sk = sessKey(a.type, rndA, a.rndB, a.wire);
    this.sess = a.legacy
      ? { scheme: 'legacy', keyNo: a.keyNo, c: mkCipher('2K3DES', sk), iv: zeros(8) }
      : { scheme: 'new', keyNo: a.keyNo, c: mkCipher(a.type, sk), iv: zeros(a.c.block) };
    return { sw2: OK, data: resp };
  }

  getVersion() {
    const uid = Buffer.from(this.s.uid, 'hex');
    return {
      sw2: OK,
      data: Buffer.concat([Buffer.from([0x04, 0x01, 0x01, 0x12, 0x00, 0x1a, 0x05]), Buffer.from([0x04, 0x01, 0x01, 0x02, 0x00, 0x1a, 0x05]), uid, Buffer.from([0x11, 0x22, 0x33, 0x44, 0x55, 0x2c, 0x2d])]),
    };
  }

  selectApp(p) {
    const aid = aidKey(p);
    this.sess = null;
    if (aid === '000000') this.sel = aid;
    else if (this.s.apps[aid]) this.sel = aid;
    else return { sw2: E.APP_NF, data: Buffer.alloc(0) };
    return { sw2: OK, data: Buffer.alloc(0) };
  }

  getCardUid() {
    if (this.sess?.scheme !== 'new') return this.err(E.AUTH);
    this.inCmd(0x51, Buffer.alloc(0), { mode: 'plain' });
    return this.out(Buffer.from(this.s.uid, 'hex'), 'full');
  }

  getAppIds(p) {
    if (!this.isPicc()) return this.err(E.PERM);
    if (!(this.s.picc.settings & 0x02) && !this.needAuth(0)) return this.err(E.AUTH);
    this.inCmd(0x6a, p, {});
    return this.out(Buffer.concat(Object.keys(this.s.apps).map((a) => Buffer.from(a, 'hex'))));
  }

  createApp(p) {
    if (!this.isPicc()) return this.err(E.PERM);
    if (!(this.s.picc.settings & 0x04) && !this.needAuth(0)) return this.err(E.AUTH);
    this.inCmd(0xca, p, {});
    const aid = aidKey(p.subarray(0, 3));
    if (aid === '000000') return this.err(E.PARAM);
    if (this.s.apps[aid]) return this.err(E.DUP);
    const ks1 = p[3];
    const ks2 = p[4];
    const n = ks2 & 0x0f;
    if (n < 1 || n > 14 || (ks2 & 0xc0) !== 0x80) return this.err(E.PARAM); // solo aplicaciones AES
    this.s.apps[aid] = { ks1, ks2, keys: Array.from({ length: n }, () => ({ type: 'AES', key: '00'.repeat(16), version: 0 })), files: {} };
    this.changed();
    return this.out(Buffer.alloc(0));
  }

  deleteApp(p) {
    if (!this.isPicc()) return this.err(E.PERM);
    if (!(this.s.picc.settings & 0x04) && !this.needAuth(0)) return this.err(E.AUTH);
    this.inCmd(0xda, p, {});
    const aid = aidKey(p);
    if (!this.s.apps[aid]) return this.err(E.APP_NF);
    delete this.s.apps[aid];
    this.changed();
    return this.out(Buffer.alloc(0));
  }

  getKeySettings(p) {
    if (!this.sess) return this.err(E.AUTH);
    this.inCmd(0x45, p, {});
    return this.out(Buffer.from([this.ks(), this.isPicc() ? 1 : this.app.keys.length]));
  }

  changeKeySettings(p) {
    if (!this.needAuth(0)) return this.err(E.AUTH);
    if (!(this.ks() & 0x08)) return this.err(E.PERM);
    let settings;
    if (this.sess.scheme === 'legacy') {
      const dec = legacyRecv(this.sess.c, p, zeros(8)).data;
      if (!dec.subarray(1, 3).equals(crc16(dec.subarray(0, 1)))) return this.err(E.INTEGRITY);
      settings = dec[0];
    } else {
      settings = this.inCmd(0x54, p, { mode: 'full', dataLen: 1 }).data[0];
    }
    if (this.isPicc()) this.s.picc.settings = settings & 0x0f;
    else this.app.ks1 = settings;
    this.changed();
    return this.sess.scheme === 'legacy' ? { sw2: OK, data: Buffer.alloc(0) } : this.out(Buffer.alloc(0));
  }

  changeKey(p) {
    if (!this.sess) return this.err(E.AUTH);
    const keyNoByte = p[0];
    const piccLevel = this.isPicc();
    let keyNo = keyNoByte & 0x0f;
    let newType = 'AES';
    if (piccLevel) {
      if (keyNo !== 0) return this.err(E.NO_KEY);
      if (!(this.s.picc.settings & 0x01)) return this.err(E.PERM);
      newType = keyNoByte & 0x80 ? 'AES' : keyNoByte & 0x40 ? '3K3DES' : 'DES';
    } else {
      keyNo = keyNoByte;
      if (keyNo >= this.app.keys.length) return this.err(E.NO_KEY);
      const ck = this.app.ks1 >> 4;
      if (ck === 0xf) return this.err(E.PERM);
      if (keyNo === 0 && !(this.app.ks1 & 0x01)) return this.err(E.PERM);
      if (this.sess.keyNo !== (ck === 0x0e ? keyNo : ck)) return this.err(E.PERM);
    }
    const same = this.sess.keyNo === keyNo;
    const cur = this.keyOf(keyNo);
    const s = this.sess;
    const bs = s.c.block;
    const klen = newType === 'AES' ? 16 : newType === '3K3DES' ? 24 : 16;
    const vlen = newType === 'AES' ? 1 : 0;
    const body = p.subarray(1);
    let dec;
    if (s.scheme === 'legacy') dec = legacyRecv(s.c, body, zeros(8)).data;
    else {
      dec = s.c.dec(body, s.iv);
      s.iv = body.subarray(body.length - bs);
    }
    let nk = dec.subarray(0, klen);
    const ver = vlen ? dec[klen] : 0;
    const blen = klen + vlen;
    let crcOk;
    if (s.scheme === 'new') {
      const crcIn = Buffer.concat([Buffer.from([0xc4, keyNoByte]), dec.subarray(0, blen)]);
      crcOk = dec.subarray(blen, blen + 4).equals(crc32(crcIn));
      if (crcOk && !same) {
        nk = xor(nk, Buffer.from(cur.key, 'hex').subarray(0, klen));
        crcOk = dec.subarray(blen + 4, blen + 8).equals(crc32(nk));
      }
    } else {
      crcOk = dec.subarray(blen, blen + 2).equals(crc16(dec.subarray(0, blen)));
      if (crcOk && !same) {
        nk = xor(nk, Buffer.from(cur.key, 'hex').subarray(0, klen));
        crcOk = dec.subarray(blen + 2, blen + 4).equals(crc16(nk));
      }
    }
    if (!crcOk) return this.err(E.INTEGRITY);
    if (piccLevel) {
      const halves = nk.subarray(0, 8).every((b, i) => (b & 0xfe) === (nk[8 + i] & 0xfe));
      this.s.picc.type = newType === 'DES' ? (halves ? 'DES' : '2K3DES') : newType;
      this.s.picc.key = nk.toString('hex');
    } else {
      cur.key = nk.toString('hex');
      cur.version = ver;
    }
    this.changed();
    if (same) {
      this.sess = null;
      return { sw2: OK, data: Buffer.alloc(0) };
    }
    return s.scheme === 'new' ? this.out(Buffer.alloc(0)) : { sw2: OK, data: Buffer.alloc(0) };
  }

  setConfiguration(p) {
    if (!this.isPicc() || !this.needAuth(0)) return this.err(E.AUTH);
    if (!(this.s.picc.settings & 0x08)) return this.err(E.PERM);
    const { header, data } = this.inCmd(0x5c, p, { hdrLen: 1, mode: 'full', dataLen: 1 });
    if (header[0] !== 0x00) return this.err(E.PARAM);
    if (data[0] & 0x02) this.s.randomUid = true;
    this.changed();
    return this.out(Buffer.alloc(0));
  }

  format() {
    if (!this.isPicc() || !this.needAuth(0)) return this.err(E.AUTH);
    this.inCmd(0xfc, Buffer.alloc(0), {});
    this.s.apps = {};
    this.changed();
    return this.out(Buffer.alloc(0));
  }

  // ----- archivos -----
  accessOk(f, kind) {
    const a = f.access; // [rw<<4|change, read<<4|write]
    const nib = { rw: a[0] >> 4, change: a[0] & 15, read: a[1] >> 4, write: a[1] & 15 };
    const need = kind === 'read' ? [nib.read, nib.rw] : [nib.write, nib.rw];
    if (need.includes(0x0e)) return true;
    return !!this.sess && need.includes(this.sess.keyNo);
  }

  getFileIds(p) {
    if (this.isPicc()) return this.err(E.PERM);
    if (!(this.app.ks1 & 0x02) && !this.needAuth(0)) return this.err(E.AUTH);
    this.inCmd(0x6f, p, {});
    return this.out(Buffer.from(Object.keys(this.app.files).map(Number)));
  }

  getFileSettings(p) {
    if (this.isPicc()) return this.err(E.PERM);
    if (!(this.app.ks1 & 0x02) && !this.sess) return this.err(E.AUTH);
    const { header } = this.inCmd(0xf5, p, { hdrLen: 1 });
    const f = this.app.files[header[0]];
    if (!f) return this.err(E.FILE_NF);
    return this.out(Buffer.concat([Buffer.from([f.type === 'backup' ? 1 : 0, f.comm]), Buffer.from(f.access), Buffer.from([f.size & 255, (f.size >> 8) & 255, (f.size >> 16) & 255])]));
  }

  createFile(ins, p) {
    if (this.isPicc()) return this.err(E.PERM);
    if (!(this.app.ks1 & 0x04) && !this.needAuth(0)) return this.err(E.AUTH);
    const { data } = this.inCmd(ins, p, {});
    const n = data[0];
    if (n > 31) return this.err(E.PARAM);
    if (this.app.files[n]) return this.err(E.DUP);
    const comm = data[1];
    if (![0, 1, 3].includes(comm)) return this.err(E.PARAM);
    const size = data[4] | (data[5] << 8) | (data[6] << 16);
    if (size < 1 || size > 8192) return this.err(E.PARAM);
    this.app.files[n] = { type: ins === 0xcb ? 'backup' : 'standard', comm, access: [data[2], data[3]], size, data: '00'.repeat(size), tmp: null };
    this.changed();
    return this.out(Buffer.alloc(0));
  }

  deleteFile(p) {
    if (this.isPicc()) return this.err(E.PERM);
    if (!(this.app.ks1 & 0x04) && !this.needAuth(0)) return this.err(E.AUTH);
    const { data } = this.inCmd(0xdf, p, {});
    if (!this.app.files[data[0]]) return this.err(E.FILE_NF);
    delete this.app.files[data[0]];
    this.changed();
    return this.out(Buffer.alloc(0));
  }

  writeData(p) {
    if (this.isPicc()) return this.err(E.PERM);
    const f = this.app.files[p[0]];
    if (!f) return this.err(E.FILE_NF);
    if (!this.accessOk(f, 'write')) return this.err(this.sess ? E.PERM : E.AUTH);
    const off = p[1] | (p[2] << 8) | (p[3] << 16);
    const len = p[4] | (p[5] << 8) | (p[6] << 16);
    const mode = f.comm === 3 ? 'full' : f.comm === 1 ? 'mac' : 'plain';
    const { data } = this.inCmd(0x3d, p, { hdrLen: 7, mode, dataLen: len });
    if (data.length !== len) return this.err(E.LENGTH);
    if (off + len > f.size) return this.err(E.BOUNDARY);
    const buf = Buffer.from(f.type === 'backup' ? (f.tmp ?? f.data) : f.data, 'hex');
    data.copy(buf, off);
    if (f.type === 'backup') f.tmp = buf.toString('hex');
    else f.data = buf.toString('hex');
    this.changed();
    return this.out(Buffer.alloc(0));
  }

  readData(p) {
    if (this.isPicc()) return this.err(E.PERM);
    const f = this.app.files[p[0]];
    if (!f) return this.err(E.FILE_NF);
    if (!this.accessOk(f, 'read')) return this.err(this.sess ? E.PERM : E.AUTH);
    this.inCmd(0xbd, p.subarray(0, 7), { hdrLen: 7 });
    const off = p[1] | (p[2] << 8) | (p[3] << 16);
    let len = p[4] | (p[5] << 8) | (p[6] << 16);
    if (len === 0) len = f.size - off;
    if (off + len > f.size) return this.err(E.BOUNDARY);
    const buf = Buffer.from(f.data, 'hex').subarray(off, off + len);
    return this.out(buf, f.comm === 3 ? 'full' : 'cmac');
  }

  commit(p) {
    if (this.isPicc()) return this.err(E.PERM);
    this.inCmd(0xc7, p, {});
    for (const f of Object.values(this.app.files)) {
      if (f.tmp) {
        f.data = f.tmp;
        f.tmp = null;
      }
    }
    this.changed();
    return this.out(Buffer.alloc(0));
  }

  abort(p) {
    if (this.isPicc()) return this.err(E.PERM);
    this.inCmd(0xa7, p, {});
    for (const f of Object.values(this.app.files)) f.tmp = null;
    return this.out(Buffer.alloc(0));
  }
}
