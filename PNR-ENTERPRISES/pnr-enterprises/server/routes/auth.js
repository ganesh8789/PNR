const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const cfg = require('../config');
const sec = require('../security');
const { HttpError, asyncH, parse, normalizeUid, passwordProblem } = require('../util');

const WRONG = 'Wrong phone/email or password.';

module.exports = function authRoutes(db) {
  const r = express.Router();
  const limiter = (max) => rateLimit({
    windowMs: 15 * 60 * 1000, limit: max, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many attempts from this device. Please wait a few minutes and try again.' }
  });
  const customerLimit = limiter(cfg.loginRateMax), adminLimit = limiter(cfg.adminRateMax);
  const loginSchema = z.object({ uid: z.string().min(1).max(254), password: z.string().min(1).max(128) });
  const signupSchema = z.object({
    name: z.string().trim().min(2, 'Enter your name.').max(80), uid: z.string().min(1).max(254),
    password: z.string().max(128), accountType: z.enum(['Retail', 'Business']).default('Retail'),
    gst: z.string().trim().max(15).regex(/^[0-9A-Za-z]*$/, 'GST number can only have letters and digits.').optional()
  });
  const passSchema = z.object({ current: z.string().min(1).max(128), next: z.string().max(128) });

  async function attempt(req, res, role) {
    const b = parse(loginSchema, req.body), uid = normalizeUid(b.uid) || b.uid.trim().toLowerCase();
    const user = (await db.query('SELECT * FROM users WHERE uid = $1 AND role = $2', [uid, role])).rows[0];
    if (!user) {
      await sec.dummyVerify(b.password);
      await sec.audit(db, req, null, role + '_login_failed', uid);
      throw new HttpError(401, WRONG);
    }
    if (Number(user.locked_until) > Date.now()) {
      await sec.audit(db, req, user.id, role + '_login_blocked', 'account locked');
      throw new HttpError(429, 'Too many wrong attempts. Please try again in a few minutes.');
    }
    if (!(await sec.verifyPassword(b.password, user.password_hash))) {
      const fails = Number(user.failed_attempts) + 1;
      if (fails >= cfg.lockAfter) {
        await db.query('UPDATE users SET failed_attempts=0,locked_until=$1 WHERE id=$2', [Date.now() + cfg.lockMs, user.id]);
        await sec.audit(db, req, user.id, role + '_account_locked', fails + ' wrong passwords');
      } else {
        await db.query('UPDATE users SET failed_attempts=$1 WHERE id=$2', [fails, user.id]);
      }
      await sec.audit(db, req, user.id, role + '_login_failed', 'wrong password');
      throw new HttpError(401, WRONG);
    }
    await db.query('UPDATE users SET failed_attempts=0,locked_until=0 WHERE id=$1', [user.id]);
    await sec.endSession(db, req);
    await sec.startSession(db, user, req, res);
    await sec.audit(db, req, user.id, role + '_login', null);
    res.json({ user: sec.publicUser(user) });
  }

  r.post('/signup', customerLimit, asyncH(async (req, res) => {
    const b = parse(signupSchema, req.body), uid = normalizeUid(b.uid);
    if (!uid) throw new HttpError(400, 'Enter a valid email address or 10-digit mobile number.');
    const problem = passwordProblem(b.password, 8);
    if (problem) throw new HttpError(400, problem);
    if ((await db.query('SELECT 1 FROM users WHERE uid = $1', [uid])).rowCount) throw new HttpError(409, 'This phone or email already has an account. Log in instead.');
    const hash = await sec.hashPassword(b.password);
    const result = await db.query(`INSERT INTO users (uid,name,password_hash,role,account_type,gst,created_at)
      VALUES ($1,$2,$3,'customer',$4,$5,$6) RETURNING *`,
      [uid, b.name, hash, b.accountType, (b.gst || '').toUpperCase(), Date.now()]);
    const user = result.rows[0];
    await sec.endSession(db, req);
    await sec.startSession(db, user, req, res);
    await sec.audit(db, req, user.id, 'signup', uid);
    res.status(201).json({ user: sec.publicUser(user) });
  }));

  r.post('/login', customerLimit, asyncH((req, res) => attempt(req, res, 'customer')));
  r.post('/admin-login', adminLimit, asyncH((req, res) => attempt(req, res, 'admin')));
  r.post('/logout', asyncH(async (req, res) => {
    if (req.user) await sec.audit(db, req, req.user.id, 'logout', null);
    await sec.endSession(db, req, res);
    res.json({ ok: true });
  }));
  r.get('/me', (req, res) => res.json({ user: req.user ? sec.publicUser(req.user) : null }));

  r.post('/password', sec.requireAuth, customerLimit, asyncH(async (req, res) => {
    const b = parse(passSchema, req.body);
    const row = (await db.query('SELECT * FROM users WHERE id = $1', [req.user.id])).rows[0];
    if (!(await sec.verifyPassword(b.current, row.password_hash))) throw new HttpError(401, 'Your current password is wrong.');
    const problem = passwordProblem(b.next, row.role === 'admin' ? 12 : 8);
    if (problem) throw new HttpError(400, problem);
    const hash = await sec.hashPassword(b.next);
    await db.query('UPDATE users SET password_hash=$1 WHERE id=$2', [hash, row.id]);
    await db.query('DELETE FROM sessions WHERE user_id=$1', [row.id]);
    await sec.startSession(db, row, req, res);
    await sec.audit(db, req, row.id, 'password_changed', null);
    res.json({ ok: true });
  }));
  return r;
};
