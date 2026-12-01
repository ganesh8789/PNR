const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const { CATEGORIES, PRODUCTS } = require('./seed');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  uid             TEXT NOT NULL UNIQUE,                 -- email (lowercase) or 10-digit phone
  name            TEXT NOT NULL,
  password_hash   TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('customer','admin')),
  account_type    TEXT NOT NULL DEFAULT 'Retail' CHECK (account_type IN ('Retail','Business')),
  gst             TEXT,
  address         TEXT,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,                           -- SHA-256 of the cookie value; the raw token is never stored
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip         TEXT,
  ua         TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS products (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  name                  TEXT NOT NULL,
  category              TEXT NOT NULL,
  icon                  TEXT NOT NULL DEFAULT '📦',
  unit                  TEXT NOT NULL,
  price_paise           INTEGER NOT NULL CHECK (price_paise > 0),
  wholesale_price_paise INTEGER NOT NULL CHECK (wholesale_price_paise > 0),
  moq                   INTEGER NOT NULL DEFAULT 1 CHECK (moq >= 1),
  stock                 INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  active                INTEGER NOT NULL DEFAULT 1,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,      -- public order code is 'PNR-' || (1000 + id)
  user_id        INTEGER NOT NULL REFERENCES users(id),
  mode           TEXT NOT NULL CHECK (mode IN ('retail','wholesale')),
  subtotal_paise INTEGER NOT NULL,
  fee_paise      INTEGER NOT NULL,
  total_paise    INTEGER NOT NULL,
  address        TEXT NOT NULL,
  payment        TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'Placed',
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);

CREATE TABLE IF NOT EXISTS order_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  name        TEXT NOT NULL,                              -- snapshot, so history survives product edits
  unit        TEXT NOT NULL,
  qty         INTEGER NOT NULL CHECK (qty > 0),
  price_paise INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER,
  action     TEXT NOT NULL,
  detail     TEXT,
  ip         TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
`;

function seedProducts(db) {
  if (db.prepare('SELECT COUNT(*) AS c FROM products').get().c > 0) return;
  const now = Date.now();
  const ins = db.prepare(`INSERT INTO products (name, category, icon, unit, price_paise, wholesale_price_paise, moq, stock, active, created_at, updated_at)
                          VALUES (?,?,?,?,?,?,?,?,1,?,?)`);
  db.transaction(() => {
    for (const p of PRODUCTS) ins.run(p[0], CATEGORIES[p[1]], p[2], p[3], p[4] * 100, p[5] * 100, p[6], p[7], now, now);
  })();
}

function openDb(file = cfg.dbFile) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  if (cfg.seedProducts) seedProducts(db);
  return db;
}

module.exports = { openDb, CATEGORIES };
