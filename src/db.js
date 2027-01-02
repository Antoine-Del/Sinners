import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function openDb(dir) {
  mkdirSync(join(dir, 'photos'), { recursive: true });
  const db = new DatabaseSync(join(dir, 'sinners.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      role TEXT NOT NULL CHECK (role IN ('admin','pm')),
      hash TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS links (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vehicles (
      id INTEGER PRIMARY KEY,
      model TEXT,
      name TEXT NOT NULL,
      -- Plus utilisée : une ligne vaut un véhicule.
      qty INTEGER NOT NULL DEFAULT 1 CHECK (qty BETWEEN 1 AND 999),
      status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','reserved','delivered','validated')),
      user_id INTEGER REFERENCES users(id),
      front TEXT,
      rear TEXT,
      photos TEXT NOT NULL DEFAULT 'pending' CHECK (photos IN ('pending','done')),
      tries INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      changed_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS deliveries (
      id INTEGER PRIMARY KEY,
      vehicle_id INTEGER REFERENCES vehicles(id) ON DELETE SET NULL,
      user_id INTEGER NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      qty INTEGER NOT NULL,
      validated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS downloads (
      url TEXT PRIMARY KEY,
      file TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value INTEGER NOT NULL
    );
    -- Plus utilisée : les pièces sont des items du stock.
    CREATE TABLE IF NOT EXISTS parts (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      price INTEGER NOT NULL CHECK (price BETWEEN 0 AND 999999999)
    );
    CREATE TABLE IF NOT EXISTS stock_items (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE
    );
    CREATE TABLE IF NOT EXISTS stock_units (
      id INTEGER PRIMARY KEY,
      item_id INTEGER NOT NULL REFERENCES stock_items(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      price INTEGER,
      pos INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stock_places (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      cash INTEGER NOT NULL DEFAULT 0 CHECK (cash >= 0),
      cash_max INTEGER
    );
    CREATE TABLE IF NOT EXISTS stock_lines (
      place_id INTEGER NOT NULL REFERENCES stock_places(id) ON DELETE CASCADE,
      unit_id INTEGER NOT NULL REFERENCES stock_units(id) ON DELETE CASCADE,
      reserve INTEGER NOT NULL CHECK (reserve IN (0, 1)),
      qty INTEGER NOT NULL CHECK (qty >= 0),
      PRIMARY KEY (place_id, unit_id, reserve)
    );
    CREATE TABLE IF NOT EXISTS debts (
      id INTEGER PRIMARY KEY,
      who TEXT NOT NULL,
      -- owed : on leur doit ; due : ils nous doivent. Texte libre.
      owed TEXT,
      due TEXT,
      created_at INTEGER NOT NULL,
      created_by TEXT NOT NULL,
      settled_at INTEGER,
      settled_by TEXT
    );
    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      rev INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL,
      updated_by TEXT
    );
    CREATE TABLE IF NOT EXISTS history (
      id INTEGER PRIMARY KEY,
      at INTEGER NOT NULL,
      who TEXT,
      area TEXT NOT NULL,
      action TEXT NOT NULL,
      subject TEXT NOT NULL,
      info TEXT NOT NULL
    );
  `);
  // Le super admin est le premier compte admin créé. Lui seul nomme et retire les admins.
  if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'super')) {
    db.exec(`BEGIN;
      ALTER TABLE users ADD COLUMN super INTEGER NOT NULL DEFAULT 0;
      UPDATE users SET super = 1 WHERE id = (SELECT MIN(id) FROM users WHERE role = 'admin');
      COMMIT;`);
  }
  if (!db.prepare('PRAGMA table_info(stock_items)').all().some((c) => c.name === 'icon')) db.exec('ALTER TABLE stock_items ADD COLUMN icon TEXT');
  // « Payé » est une date à part : la contrainte sur status ne change pas.
  if (!db.prepare('PRAGMA table_info(vehicles)').all().some((c) => c.name === 'paid_at')) db.exec('ALTER TABLE vehicles ADD COLUMN paid_at INTEGER');
  // Trouvaille du compte Sinners : heure à laquelle elle passe en payé toute seule.
  if (!db.prepare('PRAGMA table_info(vehicles)').all().some((c) => c.name === 'settle_at')) db.exec('ALTER TABLE vehicles ADD COLUMN settle_at INTEGER');
  for (const t of ['vehicles', 'deliveries']) if (!db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'moved_from')) db.exec(`ALTER TABLE ${t} ADD COLUMN moved_from INTEGER`);
  // Compte supprimé qui garde un historique : la ligne reste, invisible dans la liste des comptes.
  if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'deleted')) db.exec('ALTER TABLE users ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0');
  // Mot de passe généré par le site, à remplacer à la connexion. Les comptes déjà là gardent le leur.
  if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'must_change')) db.exec('ALTER TABLE users ADD COLUMN must_change INTEGER NOT NULL DEFAULT 0');
  // Plus de réservation : ce qui était réservé redevient à trouver.
  db.exec("UPDATE vehicles SET status = 'todo', user_id = NULL WHERE status = 'reserved'");
  return db;
}
