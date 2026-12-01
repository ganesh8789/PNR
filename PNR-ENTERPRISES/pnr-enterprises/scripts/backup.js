// Safe online backup of the database (works while the server is running).
//   npm run backup
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const cfg = require('../server/config');

const dir = process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
const dest = path.join(dir, `pnr-${stamp}.db`);

const db = new Database(cfg.dbFile, { readonly: true, fileMustExist: true });
db.backup(dest)
  .then(() => {
    db.close();
    console.log('Backup saved to ' + dest);
    // keep the newest 14 backups
    const old = fs.readdirSync(dir).filter((f) => /^pnr-.*\.db$/.test(f)).sort().reverse().slice(14);
    old.forEach((f) => fs.unlinkSync(path.join(dir, f)));
  })
  .catch((e) => { console.error('Backup failed:', e.message); process.exit(1); });
