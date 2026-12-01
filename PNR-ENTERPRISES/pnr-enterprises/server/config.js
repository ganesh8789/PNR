const path = require('path');

// Load .env if present (Node 20.12+). Missing file is fine.
try { if (process.loadEnvFile) process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch (e) { /* no .env */ }

const env = process.env;
const prod = env.NODE_ENV === 'production';
const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

module.exports = {
  prod,
  port: num(env.PORT, 3000),
  databaseUrl: env.DATABASE_URL || '',

  // Hosting
  trustProxy: env.TRUST_PROXY || '',            // e.g. "1" when behind Render/Railway/nginx
  forceHttps: env.FORCE_HTTPS === 'true',
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : prod,

  // Behaviour
  seedProducts: env.SEED_PRODUCTS !== 'false',
  wholesaleBusinessOnly: env.WHOLESALE_BUSINESS_ONLY === 'true',

  // Brute-force protection
  loginRateMax: num(env.LOGIN_RATE_MAX, 20),    // per IP per 15 min (customer login + signup)
  adminRateMax: num(env.ADMIN_LOGIN_RATE_MAX, 8), // per IP per 15 min (admin login)
  lockAfter: 5,                                  // wrong passwords before the account locks
  lockMs: 15 * 60 * 1000,

  // Sessions
  sessionMs: { customer: 7 * 24 * 3600 * 1000, admin: 8 * 3600 * 1000 },

  // Money is stored in paise (1 rupee = 100 paise)
  pricing: {
    retail: { freeAbove: 19900, fee: 2500 },
    wholesale: { freeAbove: 500000, fee: 15000, minOrder: 150000 }
  },
  payments: {
    retail: ['UPI on delivery', 'Cash on delivery'],
    wholesale: ['Bank transfer (NEFT)', 'UPI on delivery', 'Cash on delivery']
  },
  statuses: ['Placed', 'Packed', 'Out for delivery', 'Delivered'],
  lowStock: 10
};
