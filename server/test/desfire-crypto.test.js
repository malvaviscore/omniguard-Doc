// Pruebas de criptografÃ­a DESFire contra vectores pÃºblicos.
//  - CRC-32 "123456789" = CBF43926 (catÃ¡logo CRC de Greg Cook / zlib); JAMCRC = 340BC6D9.
//  - CRC-A ISO 14443-3: bytes 12 34 -> CRC 26 CF (ejemplo de ISO/IEC 14443-3 Anexo B).
//  - AES-CMAC: RFC 4493 secciÃ³n 4 (clave 2b7e1516...), vectores de 0, 16, 40 y 64 bytes y subclaves.
//  - TDEA-CMAC: NIST SP 800-38B, ejemplos de TDEA 3 claves (clave 8aa83bf8...), mensajes de 0/8/20 bytes.
//  - DiversificaciÃ³n: NXP AN10922 (AES-128): clave maestra 00112233445566778899AABBCCDDEEFF,
//    UID 04782E21801D80, AID 3042F5, identificador de sistema 4E585020416275 -> A8DD63A3B89D54B37CA802473FDA9175.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  crc32, crc16, cmac, makeCipher, zeros, diversifyAes, keyFromHex, keyToHex, sessionKey, legacySend, legacyReceive,
  cardLegacySend, cardLegacyReceive, legacySessionKey, applyDesVersion,
} from '../src/services/desfire/crypto.js';

const H = (s) => Buffer.from(s.replace(/\s+/g, ''), 'hex');
const hex = (b) => b.toString('hex');

test('CRC32 DESFire (JAMCRC) y CRC16-A', () => {
  assert.equal(hex(crc32(Buffer.from('123456789'))), 'd9c60b34'); // 0x340BC6D9 little-endian
  assert.equal(hex(crc16(H('1234'))), '26cf');
});

test('AES-CMAC RFC 4493', () => {
  const key = H('2b7e151628aed2a6abf7158809cf4f3c');
  const c = makeCipher('AES', key);
  const msg = H(
    '6bc1bee22e409f96e93d7e117393172a ae2d8a571e03ac9c9eb76fac45af8e51 30c81c46a35ce411e5fbc1191a0a52ef f69f2445df4f9b17ad2b417be66c3710'
  );
  assert.equal(hex(cmac(c, zeros(16), msg.subarray(0, 0))), 'bb1d6929e95937287fa37d129b756746');
  assert.equal(hex(cmac(c, zeros(16), msg.subarray(0, 16))), '070a16b46b4d4144f79bdd9dd04a287c');
  assert.equal(hex(cmac(c, zeros(16), msg.subarray(0, 40))), 'dfa66747de9ae63030ca32611497c827');
  assert.equal(hex(cmac(c, zeros(16), msg.subarray(0, 64))), '51f0bebf7e3b9d92fc49741779363cfe');
});

test('TDEA-CMAC NIST SP 800-38B (3 claves)', () => {
  const key = H('8aa83bf8cbda1062 0bc1bf19fbb6cd58 bc313d4a371ca8b5');
  const c = makeCipher('3K3DES', key);
  const msg = H('6bc1bee22e409f96e93d7e117393172a ae2d8a571e03ac9c9eb76fac45af8e51');
  assert.equal(hex(cmac(c, zeros(8), msg.subarray(0, 0))), 'b7a688e122ffaf95');
  assert.equal(hex(cmac(c, zeros(8), msg.subarray(0, 8))), '8e8f293136283797');
  assert.equal(hex(cmac(c, zeros(8), msg.subarray(0, 20))), '743ddbe0ce2dc2ed');
});

test('DiversificaciÃ³n AN10922 AES-128', () => {
  const master = H('00112233445566778899AABBCCDDEEFF');
  const k = diversifyAes(master, H('04782E21801D80'), H('3042F5'), H('4E585020416275'));
  assert.equal(hex(k), 'a8dd63a3b89d54b37ca802473fda9175');
});

test('Claves: formato y versiÃ³n DES', () => {
  const k = keyFromHex('DES', '0000000000000000');
  assert.equal(k.length, 16);
  assert.equal(keyToHex('DES', k), '0000000000000000');
  assert.throws(() => keyFromHex('AES', '00'));
  const v = applyDesVersion(zeros(16), 0x80);
  assert.equal(v[0] & 1, 1);
  assert.equal(v[1] & 1, 0);
});

test('SesiÃ³n: derivaciÃ³n de clave AES y encadenamiento heredado', () => {
  const a = H('000102030405060708090a0b0c0d0e0f');
  const b = H('f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff');
  assert.equal(hex(sessionKey('AES', a, b)), '00010203f0f1f2f30c0d0e0ff cfdfeff'.replace(/ /g, ''));
  // Heredado: lo que el lector envÃ­a, la tarjeta lo recibe, y viceversa (clave 2K3DES no degenerada).
  const key = H('00112233445566778899aabbccddeeff');
  const c = makeCipher('2K3DES', key);
  const plain = H('0102030405060708a1a2a3a4a5a6a7a8');
  const sent = legacySend(c, plain);
  assert.equal(hex(cardLegacyReceive(c, sent.data).data), hex(plain));
  const fromCard = cardLegacySend(c, plain);
  assert.equal(hex(legacyReceive(c, fromCard.data).data), hex(plain));
  assert.equal(legacySessionKey('2K3DES', zeros(16), a.subarray(0, 8), b.subarray(0, 8)).subarray(0, 8).toString('hex'),
    legacySessionKey('2K3DES', zeros(16), a.subarray(0, 8), b.subarray(0, 8)).subarray(8).toString('hex'));
});
