import Database from 'better-sqlite3';
import { config } from './config.js';

export const db = new Database(config.dbFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export const now = () => new Date().toISOString();

export function migrate() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NULL,
      role_id INTEGER NOT NULL REFERENCES roles(id),
      must_change_password INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      last_login TEXT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT '',
      location TEXT NOT NULL DEFAULT '',
      mqtt_username TEXT NOT NULL UNIQUE,
      mqtt_password_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unknown',
      last_payload TEXT NULL,
      last_seen TEXT NULL,
      created_at TEXT NOT NULL,
      ack_at TEXT NULL,
      ack_by TEXT NULL
    );
    CREATE TABLE IF NOT EXISTS device_health_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      payload TEXT NULL,
      ts TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_health_device_ts ON device_health_log(device_id, ts);
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NULL,
      action TEXT NOT NULL,
      detail TEXT NULL,
      ts TEXT NOT NULL
    );
  `);
  const ins = db.prepare('INSERT OR IGNORE INTO roles(name) VALUES (?)');
  for (const r of ['Administrador', 'Operador', 'Visor']) ins.run(r);

  const admin = db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
  if (!admin) {
    const role = db.prepare('SELECT id FROM roles WHERE name = ?').get('Administrador');
    db.prepare(
      `INSERT INTO users(username, password_hash, role_id, must_change_password, active, created_at)
       VALUES ('admin', NULL, ?, 1, 1, ?)`
    ).run(role.id, now());
  }
}

export function audit(userId, action, detail = null) {
  db.prepare('INSERT INTO audit_log(user_id, action, detail, ts) VALUES (?,?,?,?)').run(
    userId ?? null,
    action,
    detail == null ? null : typeof detail === 'string' ? detail : JSON.stringify(detail),
    now()
  );
}
