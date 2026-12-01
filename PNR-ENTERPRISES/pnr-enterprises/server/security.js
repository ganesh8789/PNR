const crypto = require('crypto');
const { promisify } = require('util');
const cfg = require('./config');
const { HttpError } = require('./util');

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const COOKIE = cfg.cookieSecure ? '__Host-pnr_sid' : 'pnr_sid';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

/* ---------- passwords (scrypt, per-password random salt) ---------- */
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}
async function verifyPassword(pw, stored) {
  try {
    const [alg, N, r, p, s, h] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const expect = Buffer.from(h, 'base64');
    const key = await scrypt(pw, Buffer.from(s, 'base64'), expect.length, { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem });
    return crypto.timingSafeEqual(key, expect);
  } catch (e) { return false; }
}
// Burn the same time as a real check when the account does not exist, so response time does not reveal it.
let DUMMY;
async function dummyVerify(pw) {
  DUMMY = DUMMY || (await hashPassword('not-a-real-password'));
  await verifyPassword(pw, DUMMY);
}

/* ---------- sessions: random token in an HttpOnly cookie, only its hash is stored ---------- */
function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function cookieString(value, maxAgeMs) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAgeMs / 1000)}` + (cfg.cookieSecure ? '; Secure' : '');
}
function startSession(db, user, req, res) {
  const token = crypto.randomBytes(32).toString('base64url');
  const ttl = cfg.sessionMs[user.role === 'admin' ? 'admin' : 'customer'];
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip, ua) VALUES (?,?,?,?,?,?)')
    .run(sha(token), user.id, now, now + ttl, req.ip || '', String(req.get('user-agent') || '').slice(0, 200));
  res.append('Set-Cookie', cookieString(token, ttl));
}
function endSession(db, req, res) {
  if (req.sessionHash) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionHash);
  if (res) res.append('Set-Cookie', cookieString('', 0));
}
function loadUser(db) {
  const q = db.prepare(`SELECT u.id, u.uid, u.name, u.role, u.account_type, u.gst, u.address, s.token_hash
                        FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`);
  return (req, res, next) => {
    req.user = null; req.sessionHash = null;
    const t = parseCookies(req.headers.cookie)[COOKIE];
    if (t && t.length < 200) {
      const row = q.get(sha(t), Date.now());
      if (row) { req.user = row; req.sessionHash = row.token_hash; }
    }
    next();
  };
}
const requireAuth = (req, res, next) => (req.user ? next() : next(new HttpError(401, 'Please log in first.')));
const requireRole = (role) => (req, res, next) => {
  if (!req.user) return next(new HttpError(401, 'Please log in first.'));
  if (req.user.role !== role) return next(new HttpError(403, 'You do not have access to this.'));
  next();
};
const publicUser = (u) => ({ id: u.id, uid: u.uid, name: u.name, role: u.role, accountType: u.account_type, gst: u.gst || '', address: u.address || '' });

/* ---------- CSRF: SameSite=Strict cookie plus these checks on anything that changes data ---------- */
function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    let host;
    try { host = new URL(origin).host; } catch (e) { return next(new HttpError(403, 'Blocked request.')); }
    if (host !== req.get('host')) return next(new HttpError(403, 'Blocked request from another site.'));
  }
  const site = req.get('sec-fetch-site');
  if (site && !['same-origin', 'none'].includes(site)) return next(new HttpError(403, 'Blocked request from another site.'));
  // Browsers cannot send a cross-site application/json request without a CORS preflight, so requiring the header
  // (even on body-less requests such as DELETE) shuts out forged form posts.
  if (!/^application\/json\b/i.test(req.get('content-type') || '')) return next(new HttpError(415, 'Send JSON.'));
  next();
}

/* ---------- audit trail ---------- */
function audit(db, req, userId, action, detail) {
  db.prepare('INSERT INTO audit_log (user_id, action, detail, ip, created_at) VALUES (?,?,?,?,?)')
    .run(userId == null ? null : userId, action, detail ? String(detail).slice(0, 300) : null, req.ip || '', Date.now());
}

module.exports = { hashPassword, verifyPassword, dummyVerify, startSession, endSession, loadUser, requireAuth, requireRole, publicUser, csrfGuard, audit, COOKIE };
