// Motor DESFire de punta a punta contra la tarjeta virtual del simulador (transporte en proceso).
// Las claves de prueba se generan al vuelo; nunca se imprimen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { VirtualDesfireCard } from '../../tools/access-sim/src/desfire-card.js';
import { burnCredential, revokeOnCard, EncodeError } from '../src/services/desfire/encoder.js';
import { DesfireCard } from '../src/services/desfire/card.js';
import { defaultConfig, validateConfig, validateKeys, completeKeys, toEngineProfile, validateAid } from '../src/services/desfire/profile.js';
import { encodeCardData, encodeCardDataV1, decodeCardData, LAYOUT_SIZE, dateToUnix } from '../src/services/desfire/layout.js';

function makeProfile(patch = {}, keysPatch = {}) {
  const r = validateConfig(patch, defaultConfig());
  assert.ok(!r.error, r.error);
  const keys = completeKeys(validateKeys(keysPatch, r.config).keys, r.config);
  return toEngineProfile({ name: 't', ...r.config, keys });
}
const transportFor = (card) => ({
  detect: async () => ({ ...card.activate(), }),
  transmit: async (apdu) => card.transmit(apdu),
});
const payload = (n = 1) => encodeCardData({ siteCode: 1, credentialNumber: 1234, issueCounter: n, run: '12.345.678-5', companyNumber: 7, expiry: '2026-12-31', zones: [1, 2, 9, 256] });

test('layout v2: codifica y decodifica (solo números); detecta corrupción', () => {
  const b = payload(3);
  assert.equal(b.length, LAYOUT_SIZE);
  const d = decodeCardData(b);
  assert.equal(d.version, 2);
  assert.deepEqual(d.zones, [1, 2, 9, 256]);
  assert.equal(d.credentialNumber, 1234);
  assert.equal(d.issueCounter, 3);
  assert.equal(d.siteCode, 1);
  assert.equal(d.run, '12345678-5');
  assert.equal(d.runBody, 12345678);
  assert.equal(d.companyNumber, 7);
  assert.equal(d.expiry, 20261231);
  assert.equal(d.expiryDate, '2026-12-31');
  b[22] ^= 1;
  assert.throws(() => decodeCardData(b), /CRC/);
  const base = { siteCode: 1, credentialNumber: 1, issueCounter: 0, run: '12345678-5' };
  assert.throws(() => encodeCardData({ ...base, zones: [0] }));
  assert.throws(() => encodeCardData({ ...base, run: '12345678-9' })); // DV incorrecto
  assert.throws(() => encodeCardData({ ...base, companyNumber: 70000 }));
});

test('layout v2: dígito K, sin empresa ni caducidad', () => {
  const d = decodeCardData(encodeCardData({ siteCode: 3, credentialNumber: 99, issueCounter: 255, run: '1.000.005-k' }));
  assert.equal(d.run, '1000005-K');
  assert.equal(d.runDv, 'K');
  assert.equal(d.companyNumber, 0);
  assert.equal(d.expiry, 0);
  assert.equal(d.expiryDate, null);
  assert.deepEqual(d.zones, []);
});

test('layout: una tarjeta v1 (antigua) todavía se decodifica', () => {
  const v1 = encodeCardDataV1({ siteCode: 1, credentialNumber: 55, issueCounter: 4, validFrom: dateToUnix('2026-01-01'), validTo: dateToUnix('2026-12-31', true), zones: [1, 5] });
  const d = decodeCardData(v1);
  assert.equal(d.version, 1);
  assert.equal(d.credentialNumber, 55);
  assert.deepEqual(d.zones, [1, 5]);
  assert.equal(d.run, undefined);
  v1[0] = 9; // versión desconocida (con CRC recalculado no, así que falla por CRC o por versión)
  assert.throws(() => decodeCardData(v1));
});

test('perfil: el modo de comunicación del archivo siempre es cifrado completo', () => {
  assert.ok(validateConfig({ file: { comm: 'plain' } }).error);
  assert.ok(validateConfig({ file: { comm: 'mac' } }).error);
  assert.equal(validateConfig({ file: { comm: 'full' } }).config.file.comm, 'full');
  assert.equal(validateConfig({}).config.file.comm, 'full');
  // Un perfil heredado con "plain" se normaliza a full al revalidar.
  const legacy = defaultConfig();
  legacy.file.comm = 'plain';
  assert.equal(validateConfig({}, legacy).config.file.comm, 'full');
});

test('perfil: validación de AID y configuración', () => {
  assert.ok(validateAid('000000').error);
  assert.ok(validateAid('FF1234').error);
  assert.ok(validateAid('12').error);
  assert.equal(validateAid('f51234').value, 'F51234');
  assert.ok(validateConfig({ file: { access: { read: 5 } } }).error);
  assert.ok(validateConfig({ picc: { changeKey: false, randomUid: true } }).error);
});

// El producto solo usa "full"; el motor sigue soportando plain/mac (se fuerza en el perfil de motor, no por validación).
for (const comm of ['plain', 'mac', 'full']) {
  for (const diversify of [true, false]) {
    test(`grabar tarjeta en blanco y releer (comm=${comm}, diversificación=${diversify})`, async () => {
      const card = new VirtualDesfireCard();
      const profile = makeProfile({ app: { diversify } });
      profile.file.comm = { plain: 0, mac: 1, full: 3 }[comm];
      const events = [];
      const res = await burnCredential({ transport: transportFor(card), profile, payload: payload(), progress: (e) => events.push(e) });
      assert.equal(res.uid, card.s.uid);
      assert.ok(res.piccKeyChanged && res.appCreated && res.keysChanged);
      assert.ok(events.some((e) => e.step === 'verify' && e.status === 'ok'));
      assert.equal(card.s.picc.type, 'AES');
      // Lectura independiente con el mismo perfil (cliente nuevo): datos idénticos.
      const c2 = new DesfireCard(async (a) => card.transmit(a));
      card.activate();
      await c2.selectApp(profile.aidWire);
      const { diversifyAes } = await import('../src/services/desfire/crypto.js');
      const rk = diversify ? diversifyAes(profile.master[1].key, Buffer.from(card.s.uid, 'hex'), profile.aidWire, profile.systemId) : profile.master[1].key;
      await c2.authenticate(1, 'AES', rk);
      assert.ok((await c2.readData(1, 0, LAYOUT_SIZE, { plain: 0, mac: 1, full: 3 }[comm])).equals(payload()));
      // Las claves no están en las tramas de progreso.
      assert.ok(!JSON.stringify(events).match(/[0-9A-F]{32}/));
    });
  }
}

test('regrabar (re-burn): solo actualiza datos con contador nuevo', async () => {
  const card = new VirtualDesfireCard();
  const profile = makeProfile();
  await burnCredential({ transport: transportFor(card), profile, payload: payload(1) });
  const r2 = await burnCredential({ transport: transportFor(card), profile, payload: payload(2) });
  assert.ok(!r2.piccKeyChanged && !r2.appCreated && !r2.keysChanged);
  assert.equal(Object.keys(card.s.apps).length, 1);
  const stored = Buffer.from(Object.values(card.s.apps)[0].files[1].data, 'hex');
  assert.equal(decodeCardData(stored).issueCounter, 2);
});

test('clave PICC incorrecta: falla en picc-auth con mensaje claro', async () => {
  const card = new VirtualDesfireCard();
  await burnCredential({ transport: transportFor(card), profile: makeProfile(), payload: payload() });
  await assert.rejects(
    burnCredential({ transport: transportFor(card), profile: makeProfile(), payload: payload() }), // otro perfil con claves distintas
    (e) => e instanceof EncodeError && e.step === 'picc-auth' && /no coincide/.test(e.message)
  );
});

test('perfil con tipo de clave actual erróneo (AES) graba igual una tarjeta en blanco (respaldo de fábrica)', async () => {
  for (const changeKey of [true, false]) {
    const card = new VirtualDesfireCard();
    const profile = makeProfile({ picc: { currentType: 'AES', changeKey } });
    assert.equal(profile.piccCurrent.type, 'AES');
    const res = await burnCredential({ transport: transportFor(card), profile, payload: payload() });
    assert.ok(res.appCreated);
    assert.equal(res.piccKeyChanged, changeKey);
    assert.equal(card.s.picc.type, changeKey ? 'AES' : 'DES');
  }
});

test('rotación de claves: perfil nuevo con historial regraba una tarjeta del perfil anterior', async () => {
  const card = new VirtualDesfireCard();
  const old = makeProfile();
  await burnCredential({ transport: transportFor(card), profile: old, payload: payload(1) });
  const next = makeProfile();
  const r = await burnCredential({ transport: transportFor(card), profile: next, history: [old], payload: payload(2) });
  assert.ok(r.piccKeyChanged && r.keysChanged);
  await assert.rejects(burnCredential({ transport: transportFor(card), profile: old, payload: payload(3) }), (e) => e.step === 'picc-auth');
  const again = await burnCredential({ transport: transportFor(card), profile: next, payload: payload(3) });
  assert.ok(!again.keysChanged);
});

test('archivo backup con commit y cambio de tamaño del archivo', async () => {
  const card = new VirtualDesfireCard();
  const profile = makeProfile({ file: { type: 'backup' } });
  await burnCredential({ transport: transportFor(card), profile, payload: payload() });
  const f = Object.values(card.s.apps)[0].files[1];
  assert.equal(f.type, 'backup');
  assert.equal(f.tmp, null);
  assert.equal(decodeCardData(Buffer.from(f.data, 'hex')).credentialNumber, 1234);
});

test('UID aleatorio y ajustes de clave del PICC', async () => {
  const card = new VirtualDesfireCard();
  const profile = makeProfile({ picc: { randomUid: true, settings: { freeDirList: false, freeCreateDelete: false, configChangeable: false, allowChangeMaster: true } } });
  const r = await burnCredential({ transport: transportFor(card), profile, payload: payload() });
  assert.ok(r.randomUidSet);
  assert.ok(card.s.randomUid);
  assert.equal(card.s.picc.settings, 0x01);
  const act = card.activate();
  assert.equal(act.uid.length, 8);
  assert.ok(act.uid.startsWith('08'));
  // Regrabar con UID aleatorio: obtiene el UID real tras autenticar y no repite la configuración.
  const r2 = await burnCredential({ transport: transportFor(card), profile, payload: payload(2) });
  assert.equal(r2.uid, card.s.uid);
  assert.ok(!r2.randomUidSet);
});

test('clave PICC actual AES y sin cambiar la clave PICC', async () => {
  const card = new VirtualDesfireCard();
  const profile = makeProfile({ picc: { changeKey: false, newType: 'AES' } });
  const r = await burnCredential({ transport: transportFor(card), profile, payload: payload() });
  assert.ok(!r.piccKeyChanged);
  assert.equal(card.s.picc.type, 'DES'); // sigue con la clave de fábrica
  assert.ok(r.appCreated);
});

test('PICC 3K3DES y 2K3DES como clave nueva', async () => {
  for (const newType of ['3K3DES', '2K3DES']) {
    const card = new VirtualDesfireCard();
    const profile = makeProfile({ picc: { newType } });
    await burnCredential({ transport: transportFor(card), profile, payload: payload() });
    assert.equal(card.s.picc.type, newType);
    const again = await burnCredential({ transport: transportFor(card), profile, payload: payload(2) });
    assert.ok(!again.piccKeyChanged);
  }
});

test('revocar: borra la aplicación; sin aplicación no falla', async () => {
  const card = new VirtualDesfireCard();
  const profile = makeProfile();
  await burnCredential({ transport: transportFor(card), profile, payload: payload() });
  const r = await revokeOnCard({ transport: transportFor(card), profile });
  assert.ok(r.deleted);
  assert.equal(Object.keys(card.s.apps).length, 0);
  const r2 = await revokeOnCard({ transport: transportFor(card), profile });
  assert.ok(!r2.deleted);
});

test('cancelación y tarjeta que no es DESFire', async () => {
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(burnCredential({ transport: transportFor(new VirtualDesfireCard()), profile: makeProfile(), payload: payload(), signal: ac.signal }), /cancelada/);
  const bad = { detect: async () => ({ uid: '04AABBCC' }), transmit: async () => Buffer.from([0x6a, 0x81]) };
  await assert.rejects(burnCredential({ transport: bad, profile: makeProfile(), payload: payload() }), (e) => e.step === 'version');
});
