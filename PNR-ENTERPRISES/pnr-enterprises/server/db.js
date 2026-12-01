const { Pool, types } = require('pg');
const cfg = require('./config');
const { CATEGORIES, PRODUCTS } = require('./seed');

// PostgreSQL int8 values are milliseconds since epoch here and remain safely
// within JavaScript's integer precision for the life of this application.
types.setTypeParser(20, (value) => Number(value));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('customer','admin')),
  account_type TEXT NOT NULL DEFAULT 'Retail' CHECK (account_type IN ('Retail','Business')),
  gst TEXT,
  address TEXT,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until BIGINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  ip TEXT,
  ua TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '📦',
  unit TEXT NOT NULL,
  price_paise INTEGER NOT NULL CHECK (price_paise > 0),
  wholesale_price_paise INTEGER NOT NULL CHECK (wholesale_price_paise > 0),
  moq INTEGER NOT NULL DEFAULT 1 CHECK (moq >= 1),
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  mode TEXT NOT NULL CHECK (mode IN ('retail','wholesale')),
  subtotal_paise INTEGER NOT NULL,
  fee_paise INTEGER NOT NULL,
  total_paise INTEGER NOT NULL,
  address TEXT NOT NULL,
  payment TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Placed',
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  price_paise INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  detail TEXT,
  ip TEXT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
-- This app uses its own server-side cookie authentication and never exposes
-- database access through Supabase's Data API. Keep public tables unavailable
-- to Supabase API roles as defense in depth; the trusted postgres connection
-- used by this server remains able to access them.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
`;

function createDatabase(pool) {
  return {
    query: (text, values = []) => pool.query(text, values),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await work({ query: (text, values = []) => client.query(text, values) });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end()
  };
}

async function seedProducts(db) {
  const count = await db.query('SELECT COUNT(*) AS c FROM products');
  if (Number(count.rows[0].c) > 0) return;
  const now = Date.now();
  await db.transaction(async (tx) => {
    for (const p of PRODUCTS) {
      await tx.query(
        `INSERT INTO products (name, category, icon, unit, price_paise, wholesale_price_paise, moq, stock, active, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,$9,$9)`,
        [p[0], CATEGORIES[p[1]], p[2], p[3], p[4] * 100, p[5] * 100, p[6], p[7], now]
      );
    }
  });
}

async function openDb() {
  if (!cfg.databaseUrl) throw new Error('DATABASE_URL is required for Supabase Postgres.');
  const pool = new Pool({
    connectionString: cfg.databaseUrl,
    ssl: { rejectUnauthorized: true },
    // One Render instance on the free plan connects through Supabase's shared
    // session pooler (IPv4 compatible); keep the app-side pool deliberately small.
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
    application_name: 'pnr-enterprises'
  });
  const db = createDatabase(pool);
  try {
    await db.query('SELECT 1');
    await db.query(SCHEMA);
    if (cfg.seedProducts) await seedProducts(db);
    return db;
  } catch (err) {
    await db.close();
    throw err;
  }
}

module.exports = { openDb, CATEGORIES };
