const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const cfg = require('./config');
const { openDb } = require('./db');
const sec = require('./security');
const { HttpError } = require('./util');

function createApp(db) {
  const app = express();
  if (cfg.trustProxy) app.set('trust proxy', /^\d+$/.test(cfg.trustProxy) ? Number(cfg.trustProxy) : cfg.trustProxy);

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", 'https://fonts.googleapis.com'],
        styleSrcAttr: ["'unsafe-inline'"],
        fontSrc: ['https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"]
      }
    },
    crossOriginEmbedderPolicy: false
  }));

  if (cfg.forceHttps) {
    app.use((req, res, next) => (req.secure ? next() : res.redirect(301, 'https://' + req.get('host') + req.originalUrl)));
  }

  app.use(express.json({ limit: '50kb' }));
  app.use('/api', rateLimit({
    windowMs: 15 * 60 * 1000, limit: 1500, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many requests. Please slow down.' }
  }));
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use('/api', sec.loadUser(db));
  app.use('/api', sec.csrfGuard);

  app.use('/api/auth', require('./routes/auth')(db));
  app.use('/api/admin', require('./routes/admin')(db));
  app.use('/api', require('./routes/shop')(db));
  app.use('/api', (req, res, next) => next(new HttpError(404, 'Not found.')));

  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: cfg.prod ? '1h' : 0 }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'That request was not valid JSON.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That request is too large.' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  });

  return app;
}

async function start() {
  const db = await openDb();
  const app = createApp(db);
  const hasAdmin = (await db.query("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1")).rowCount > 0;
  const server = app.listen(cfg.port, () => {
    console.log(`PNR ENTERPRISES running on http://localhost:${cfg.port}`);
    if (!hasAdmin) console.log('No admin account yet. Create one with:  npm run create-admin');
    if (cfg.prod && !cfg.cookieSecure) console.warn('WARNING: COOKIE_SECURE is off in production. Serve the site over HTTPS.');
  });
  setInterval(() => db.query('DELETE FROM sessions WHERE expires_at < $1', [Date.now()]).catch(console.error), 60 * 60 * 1000).unref();
  const stop = () => server.close(async () => { await db.close(); process.exit(0); });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (require.main === module) start().catch((err) => { console.error(err); process.exit(1); });
module.exports = { createApp };
