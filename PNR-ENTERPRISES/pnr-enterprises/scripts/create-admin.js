// Create (or reset the password of) an admin account.
//   npm run create-admin -- owner@example.com "Owner Name"
//   npm run create-admin -- owner@example.com --reset
// The password is read from ADMIN_PASSWORD or typed at the prompt (hidden). It is never stored in plain text.
const readline = require('readline');
const { openDb } = require('../server/db');
const sec = require('../server/security');
const { normalizeUid, passwordProblem } = require('../server/util');

function ask(q, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => process.stdout.write(s.includes(q) ? s : '*');
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a); });
  });
}

(async () => {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const reset = process.argv.includes('--reset');
  const email = normalizeUid(args[0] || process.env.ADMIN_EMAIL || (await ask('Admin email: ')));
  if (!email || !email.includes('@')) { console.error('Admin ID must be an email address.'); process.exit(1); }

  const db = openDb();
  const existing = db.prepare('SELECT * FROM users WHERE uid = ?').get(email);
  if (existing && existing.role !== 'admin') { console.error('That email belongs to a customer account. Use a different email.'); process.exit(1); }
  if (existing && !reset) { console.error('An admin with that email already exists. Add --reset to set a new password.'); process.exit(1); }

  const name = existing ? existing.name : (args[1] || 'Admin');
  const pw = process.env.ADMIN_PASSWORD || (await ask('Password (12+ characters): ', true));
  const problem = passwordProblem(pw, 12);
  if (problem) { console.error(problem); process.exit(1); }
  const hash = await sec.hashPassword(pw);

  if (existing) {
    db.prepare('UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = 0 WHERE id = ?').run(hash, existing.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
    console.log('Password updated and old sessions signed out for ' + email);
  } else {
    db.prepare("INSERT INTO users (uid, name, password_hash, role, account_type, created_at) VALUES (?,?,?,'admin','Business',?)").run(email, name, hash, Date.now());
    console.log('Admin created: ' + email);
  }
  db.close();
})();
