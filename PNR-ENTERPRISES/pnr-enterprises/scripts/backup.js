// Create a PostgreSQL custom-format backup locally. Requires pg_dump on PATH.
// Keep DATABASE_URL private; this script never prints it.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const cfg = require('../server/config');

if (!cfg.databaseUrl) {
  console.error('Set DATABASE_URL before running a backup.');
  process.exit(1);
}

const url = new URL(cfg.databaseUrl);
const dir = process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
const dest = path.join(dir, `pnr-${stamp}.dump`);
const args = [
  '--host', url.hostname,
  '--port', url.port || '5432',
  '--username', decodeURIComponent(url.username),
  '--dbname', decodeURIComponent(url.pathname.replace(/^\//, '')),
  '--format=custom', '--no-password', '--file', dest
];
const result = spawnSync('pg_dump', args, {
  stdio: 'inherit',
  env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password), PGSSLMODE: 'require' }
});
if (result.error || result.status !== 0) {
  if (result.error) console.error('Backup failed:', result.error.message);
  process.exit(1);
}
console.log('Backup saved to ' + dest);
const old = fs.readdirSync(dir).filter((name) => /^pnr-.*\.dump$/.test(name)).sort().reverse().slice(14);
old.forEach((name) => fs.unlinkSync(path.join(dir, name)));
