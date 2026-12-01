// Create or reset an admin account. The password is never stored in plain text.
const readline = require('readline');
const { openDb } = require('../server/db');
const sec = require('../server/security');
const { normalizeUid, passwordProblem } = require('../server/util');

function ask(q, hidden) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => process.stdout.write(s.includes(q) ? s : '*');
    rl.question(q, (answer) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(answer); });
  });
}

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const reset = process.argv.includes('--reset');
  const email = normalizeUid(args[0] || process.env.ADMIN_EMAIL || (await ask('Admin email: ')));
  if (!email || !email.includes('@')) throw new Error('Admin ID must be an email address.');

  const db = await openDb();
  try {
    const existing = (await db.query('SELECT * FROM users WHERE uid=$1', [email])).rows[0];
    if (existing && existing.role !== 'admin') throw new Error('That email belongs to a customer account. Use a different email.');
    if (existing && !reset) throw new Error('An admin with that email already exists. Add --reset to set a new password.');
    const name = existing ? existing.name : (args[1] || 'Admin');
    const password = process.env.ADMIN_PASSWORD || (await ask('Password (12+ characters): ', true));
    const problem = passwordProblem(password, 12);
    if (problem) throw new Error(problem);
    const hash = await sec.hashPassword(password);

    if (existing) {
      await db.query('UPDATE users SET password_hash=$1,failed_attempts=0,locked_until=0 WHERE id=$2', [hash, existing.id]);
      await db.query('DELETE FROM sessions WHERE user_id=$1', [existing.id]);
      console.log('Password updated and old sessions signed out for ' + email);
    } else {
      await db.query("INSERT INTO users (uid,name,password_hash,role,account_type,created_at) VALUES ($1,$2,$3,'admin','Business',$4)",
        [email, name, hash, Date.now()]);
      console.log('Admin created: ' + email);
    }
  } finally {
    await db.close();
  }
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; });
