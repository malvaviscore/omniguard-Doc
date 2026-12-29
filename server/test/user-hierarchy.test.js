// Jerarquía de usuarios (M1): quien no es Administrador no toca a quien tiene más permisos ni se da más a sí mismo.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import { createServer, newPassword } from './_servidor-seguridad.mjs';

let srv;
let admin; // token
const role = {};
const users = {};
let boss; // Operador con escritura en Usuarios

/** Usuario listo para usar, escrito en la base con un hash de costo bajo para que la prueba dure poco. */
async function createUser(username, roleName) {
  const password = newPassword();
  const db = new Database(srv.dbFile);
  const id = Number(
    db.prepare('INSERT INTO users(username, password_hash, role_id, must_change_password, active, created_at) VALUES (?,?,?,0,1,?)')
      .run(username, bcrypt.hashSync(password, 4), role[roleName], new Date().toISOString()).lastInsertRowid
  );
  db.prepare('INSERT INTO user_roles(user_id, role_id) VALUES (?,?)').run(id, role[roleName]);
  db.close();
  const l = await srv.login(username, password);
  assert.equal(l.status, 200);
  return { id, username, password, token: l.data.token };
}
const as = (who) => (method, url, body) => srv.http(method, url, { token: who.token, body });
const get = async (id) => (await srv.http('GET', `/api/users/${id}`, { token: admin })).data;

before(async () => {
  srv = await createServer('omni-hierarchy-');
  await srv.start();
  admin = await srv.admin();
  for (const r of (await srv.http('GET', '/api/roles', { token: admin })).data) role[r.name] = r.id;
  assert.equal((await srv.http('PUT', `/api/roles/${role.Operador}/permissions`, { token: admin, body: { permissions: { users: 'write' } } })).status, 200);
  boss = await createUser('gestor', 'Operador');
  users.super = await createUser('jefa', 'Supervisor');
  users.oper = await createUser('turno', 'Operador');
  users.root = await createUser('raiz', 'Administrador');
});

after(async () => { await srv?.remove(); });

for (const target of ['root', 'super']) {
  test(`no Administrador: no desactiva, renombra, restablece, quita 2FA ni elimina (${target})`, async () => {
    const req = as(boss);
    const { id, username, password } = users[target];
    for (const body of [{ active: false }, { username: `${username}-x` }, { roleIds: [role.Operador] }]) {
      assert.equal((await req('PUT', `/api/users/${id}`, body)).status, 403, JSON.stringify(body));
    }
    assert.equal((await req('POST', `/api/users/${id}/reset-password`, { password: newPassword() })).status, 403);
    assert.equal((await req('POST', `/api/users/${id}/totp/reset`, {})).status, 403);
    assert.equal((await req('DELETE', `/api/users/${id}`)).status, 403);
    const u = await get(id);
    assert.equal(u.active, true);
    assert.equal(u.username, username);
    assert.equal((await srv.login(username, password)).status, 200);
  });
}

test('no Administrador: no cambia sus propios roles ni asigna roles con más permisos', async () => {
  const req = as(boss);
  for (const roleIds of [[role.Operador, role.Supervisor], [role.Supervisor], [role.Operador, role.Administrador]]) {
    assert.equal((await req('PUT', `/api/users/${boss.id}`, { roleIds })).status, 403, JSON.stringify(roleIds));
  }
  assert.deepEqual((await get(boss.id)).roles, ['Operador']);
  assert.equal((await req('PUT', `/api/users/${users.oper.id}`, { roleIds: [role.Operador, role.Supervisor] })).status, 403);
  assert.equal((await req('POST', '/api/users', { username: 'colado', password: newPassword(), roleIds: [role.Supervisor] })).status, 403);
});

test('no Administrador: sí gestiona a quien no tiene más permisos, y la lista lo indica', async () => {
  const req = as(boss);
  const list = (await req('GET', '/api/users')).data;
  const manageable = (name) => list.find((u) => u.username === name).manageable;
  assert.deepEqual(['admin', 'raiz', 'jefa', 'turno', 'gestor'].map(manageable), [false, false, false, true, true]);
  const roles = (await req('GET', '/api/roles')).data;
  assert.deepEqual(roles.map((r) => [r.name, r.assignable]).sort(), [['Administrador', false], ['Operador', true], ['Supervisor', false]]);
  const c = await req('POST', '/api/users', { username: 'nuevo', password: newPassword(), roleIds: [role.Operador] });
  assert.equal(c.status, 201);
  assert.equal((await req('PUT', `/api/users/${c.data.id}`, { username: 'nuevo2' })).status, 200);
  assert.equal((await req('PUT', `/api/users/${boss.id}`, { username: 'gestor' })).status, 200);
  assert.equal((await req('POST', `/api/users/${c.data.id}/reset-password`, { password: newPassword() })).status, 200);
  assert.equal((await req('DELETE', `/api/users/${c.data.id}`)).status, 200);
});

test('el Supervisor conserva el restablecimiento de Operadores aunque la matriz de Operador sea mayor', async () => {
  const r = await as(users.super)('POST', `/api/users/${users.oper.id}/reset-password`, { password: newPassword() });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await as(users.super)('POST', `/api/users/${users.root.id}/reset-password`, { password: newPassword() })).status, 403);
});

test('el Administrador puede con todos', async () => {
  for (const u of [users.super, users.root]) {
    assert.equal((await srv.http('PUT', `/api/users/${u.id}`, { token: admin, body: { active: false } })).status, 200);
    assert.equal((await srv.http('DELETE', `/api/users/${u.id}`, { token: admin })).status, 200);
  }
});

test('regla de contraseñas en alta y restablecimiento según los roles', async () => {
  const create = (body) => srv.http('POST', '/api/users', { token: admin, body });
  const short = 'Xk3-9qzTab'; // 10: sirve para Operador, no para Administrador
  let r = await create({ username: 'otroadmin', password: short, roleIds: [role.Administrador] });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, 'WEAK_PASSWORD');
  assert.match(r.data.message, /12/);
  r = await create({ username: 'corto', password: short, roleIds: [role.Operador] });
  assert.equal(r.status, 201);
  for (const password of ['password123', 'abc-largo-99']) {
    const x = await srv.http('POST', `/api/users/${r.data.id}/reset-password`, { token: admin, body: { password } });
    assert.equal(x.status, password === 'password123' ? 400 : 200);
  }
  r = await srv.http('POST', `/api/users/${r.data.id}/reset-password`, { token: admin, body: { password: 'xx-corto-9999' } });
  assert.equal(r.data.error, 'WEAK_PASSWORD'); // contiene el usuario
  r = await srv.http('POST', '/api/devices', { token: admin, body: { name: 'S', mqttUsername: 's1', mqttPassword: '12345678' } });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, 'VALIDATION');
});
