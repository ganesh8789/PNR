process.env.DB_PATH = ':memory:';
process.env.LOGIN_RATE_MAX = '1000';
process.env.ADMIN_LOGIN_RATE_MAX = '1000';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { openDb } = require('../server/db');
const { createApp } = require('../server');
const sec = require('../server/security');

let server, base, db;
const ADMIN = { uid: 'owner@pnr.example', password: 'Correct-Horse-Battery-9' };

async function call(method, path, { body, jar, headers } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(jar && jar.cookie ? { cookie: jar.cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const sc = res.headers.getSetCookie();
  if (jar && sc.length) {
    const c = sc[sc.length - 1].split(';')[0];
    jar.cookie = c.endsWith('=') ? '' : c;
  }
  let data = null;
  try { data = await res.json(); } catch (e) { /* no body */ }
  return { status: res.status, data, setCookie: sc };
}

test.before(async () => {
  db = openDb(':memory:');
  const hash = await sec.hashPassword(ADMIN.password);
  db.prepare("INSERT INTO users (uid, name, password_hash, role, account_type, created_at) VALUES (?,?,?,'admin','Business',?)").run(ADMIN.uid, 'Owner', hash, Date.now());
  const app = createApp(db);
  await new Promise((r) => { server = app.listen(0, r); });
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => { server.close(); db.close(); });

const productId = async (name) => (await call('GET', '/api/products')).data.products.find((p) => p.name === name).id;
const stockOf = async (name) => (await call('GET', '/api/products')).data.products.find((p) => p.name === name).stock;

test('catalogue is public and exposes no internal fields', async () => {
  const r = await call('GET', '/api/products');
  assert.equal(r.status, 200);
  assert.equal(r.data.products.length, 38);
  assert.equal('active' in r.data.products[0], false);
  assert.equal('password_hash' in r.data.products[0], false);
});

test('signup validates input and sets a hardened session cookie', async () => {
  const jar = {};
  assert.equal((await call('POST', '/api/auth/signup', { body: { name: 'Ravi K', uid: 'not-valid', password: 'Str0ng-pass-1' } })).status, 400);
  assert.equal((await call('POST', '/api/auth/signup', { body: { name: 'Ravi K', uid: 'ravi@example.com', password: 'short' } })).status, 400);
  assert.equal((await call('POST', '/api/auth/signup', { body: { name: 'Ravi K', uid: 'ravi@example.com', password: 'password123' } })).status, 400);
  const ok = await call('POST', '/api/auth/signup', { jar, body: { name: 'Ravi K', uid: 'Ravi@Example.com', password: 'Str0ng-pass-1' } });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.user.uid, 'ravi@example.com');
  assert.equal(ok.data.user.role, 'customer');
  assert.equal('password_hash' in ok.data.user, false);
  const cookie = ok.setCookie[0];
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const dup = await call('POST', '/api/auth/signup', { body: { name: 'Other', uid: 'ravi@example.com', password: 'Str0ng-pass-1' } });
  assert.equal(dup.status, 409);
  // phone numbers normalise
  assert.equal((await call('POST', '/api/auth/signup', { body: { name: 'Anita', uid: '+91 98765 43210', password: 'Str0ng-pass-2' } })).data.user.uid, '9876543210');
});

test('passwords are hashed and session tokens are not stored raw', async () => {
  const u = db.prepare("SELECT password_hash FROM users WHERE uid = 'ravi@example.com'").get();
  assert.match(u.password_hash, /^scrypt\$/);
  assert.equal(u.password_hash.includes('Str0ng-pass-1'), false);
  const jar = {};
  await call('POST', '/api/auth/login', { jar, body: { uid: 'ravi@example.com', password: 'Str0ng-pass-1' } });
  const token = jar.cookie.split('=')[1];
  assert.equal(db.prepare('SELECT 1 FROM sessions WHERE token_hash = ?').get(token), undefined);
  assert.ok(db.prepare('SELECT 1 FROM sessions WHERE token_hash = ?').get(crypto.createHash('sha256').update(token).digest('hex')));
});

test('wrong password gives one generic error, then the account locks', async () => {
  await call('POST', '/api/auth/signup', { body: { name: 'Lock Me', uid: 'lock@example.com', password: 'Str0ng-pass-3' } });
  const unknown = await call('POST', '/api/auth/login', { body: { uid: 'nobody@example.com', password: 'whatever-1' } });
  const wrong = await call('POST', '/api/auth/login', { body: { uid: 'lock@example.com', password: 'wrong-pass-1' } });
  assert.equal(unknown.status, 401);
  assert.equal(wrong.status, 401);
  assert.equal(unknown.data.error, wrong.data.error);
  for (let i = 0; i < 4; i++) await call('POST', '/api/auth/login', { body: { uid: 'lock@example.com', password: 'wrong-pass-1' } });
  const locked = await call('POST', '/api/auth/login', { body: { uid: 'lock@example.com', password: 'Str0ng-pass-3' } });
  assert.equal(locked.status, 429, 'correct password must be refused while locked');
});

test('customer and admin logins are separate doors', async () => {
  assert.equal((await call('POST', '/api/auth/login', { body: ADMIN })).status, 401, 'admin cannot use the customer door');
  assert.equal((await call('POST', '/api/auth/admin-login', { body: { uid: 'ravi@example.com', password: 'Str0ng-pass-1' } })).status, 401, 'customer cannot use the admin door');
  const jar = {};
  assert.equal((await call('POST', '/api/auth/admin-login', { jar, body: ADMIN })).status, 200);
  assert.equal((await call('GET', '/api/auth/me', { jar })).data.user.role, 'admin');
});

test('admin routes reject anonymous visitors and customers', async () => {
  assert.equal((await call('GET', '/api/admin/stats')).status, 401);
  const cust = {};
  await call('POST', '/api/auth/login', { jar: cust, body: { uid: 'ravi@example.com', password: 'Str0ng-pass-1' } });
  for (const [m, p] of [['GET', '/api/admin/stats'], ['GET', '/api/admin/orders'], ['GET', '/api/admin/audit'], ['GET', '/api/admin/products']]) {
    assert.equal((await call(m, p, { jar: cust })).status, 403, p);
  }
  assert.equal((await call('POST', '/api/admin/products', { jar: cust, body: { name: 'x' } })).status, 403);
  assert.equal((await call('PATCH', '/api/admin/orders/PNR-1001', { jar: cust, body: { status: 'Delivered' } })).status, 403);
});

test('retail order: server sets the prices, fee and stock', async () => {
  const jar = {};
  await call('POST', '/api/auth/login', { jar, body: { uid: 'ravi@example.com', password: 'Str0ng-pass-1' } });
  const tomato = await productId('Tomato');
  const before = await stockOf('Tomato');
  const r = await call('POST', '/api/orders', { jar, body: { mode: 'retail', items: [{ productId: tomato, qty: 2, price: 1 }], address: '12, 2nd Cross, Bengaluru', payment: 'UPI on delivery', total: 1 } });
  assert.equal(r.status, 201);
  assert.equal(r.data.order.subtotal, 76);
  assert.equal(r.data.order.fee, 25);
  assert.equal(r.data.order.total, 101, 'client-sent price/total are ignored');
  assert.equal(await stockOf('Tomato'), before - 2);
  const mine = await call('GET', '/api/orders/mine', { jar });
  assert.equal(mine.data.orders.length, 1);
  assert.equal((await call('POST', '/api/orders', { jar, body: { mode: 'retail', items: [{ productId: tomato, qty: 1 }], address: '12, 2nd Cross, Bengaluru', payment: 'Bitcoin' } })).status, 400);
});

test('over-ordering fails and rolls everything back', async () => {
  const jar = {};
  await call('POST', '/api/auth/login', { jar, body: { uid: 'ravi@example.com', password: 'Str0ng-pass-1' } });
  const milk = await productId('Toned Milk'), garam = await productId('Garam Masala');
  const m0 = await stockOf('Toned Milk'), g0 = await stockOf('Garam Masala');
  const r = await call('POST', '/api/orders', { jar, body: { mode: 'retail', items: [{ productId: milk, qty: 1 }, { productId: garam, qty: 99 }], address: '12, 2nd Cross, Bengaluru', payment: 'Cash on delivery' } });
  assert.equal(r.status, 409);
  assert.equal(await stockOf('Toned Milk'), m0, 'earlier line must not keep its stock deduction');
  assert.equal(await stockOf('Garam Masala'), g0);
  assert.equal((await call('POST', '/api/orders', { jar, body: { mode: 'retail', items: [{ productId: milk, qty: -3 }], address: '12, 2nd Cross, Bengaluru', payment: 'Cash on delivery' } })).status, 400);
});

test('wholesale rules: minimum units and minimum order value', async () => {
  const jar = {};
  await call('POST', '/api/auth/login', { jar, body: { uid: 'ravi@example.com', password: 'Str0ng-pass-1' } });
  const onion = await productId('Onion');
  const addr = '12, 2nd Cross, Bengaluru';
  assert.equal((await call('POST', '/api/orders', { jar, body: { mode: 'wholesale', items: [{ productId: onion, qty: 5 }], address: addr, payment: 'Bank transfer (NEFT)' } })).status, 422);
  assert.equal((await call('POST', '/api/orders', { jar, body: { mode: 'wholesale', items: [{ productId: onion, qty: 30 }], address: addr, payment: 'Bank transfer (NEFT)' } })).status, 422, '30 x 34 = 1020 is under the 1,500 minimum');
  const ok = await call('POST', '/api/orders', { jar, body: { mode: 'wholesale', items: [{ productId: onion, qty: 50 }], address: addr, payment: 'Bank transfer (NEFT)' } });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.order.subtotal, 1700);
  assert.equal(ok.data.order.fee, 150);
  assert.equal(ok.data.order.total, 1850);
});

test('admin can manage orders and products, and it is all logged', async () => {
  const jar = {};
  await call('POST', '/api/auth/admin-login', { jar, body: ADMIN });
  const orders = await call('GET', '/api/admin/orders', { jar });
  assert.ok(orders.data.orders.length >= 2);
  assert.ok(orders.data.orders[0].customerName);
  const code = orders.data.orders[0].id;
  assert.equal((await call('PATCH', '/api/admin/orders/' + code, { jar, body: { status: 'Packed' } })).status, 200);
  assert.equal((await call('PATCH', '/api/admin/orders/' + code, { jar, body: { status: 'Teleported' } })).status, 400);
  assert.equal((await call('PATCH', '/api/admin/orders/PNR-9999', { jar, body: { status: 'Packed' } })).status, 404);

  const bad = await call('POST', '/api/admin/products', { jar, body: { name: 'Ghee', category: 'Dairy & Eggs', icon: '🧈', unit: '500 ml', price: 300, wholesalePrice: 350, moq: 6, stock: 40 } });
  assert.equal(bad.status, 400);
  const add = await call('POST', '/api/admin/products', { jar, body: { name: 'Ghee', category: 'Dairy & Eggs', icon: '🧈', unit: '500 ml', price: 330.5, wholesalePrice: 300, moq: 6, stock: 40 } });
  assert.equal(add.status, 201);
  assert.equal(add.data.product.price, 330.5);
  const id = add.data.product.id;
  assert.equal((await call('PATCH', '/api/admin/products/' + id, { jar, body: { stock: 12, price: 320 } })).data.product.stock, 12);
  assert.equal((await call('DELETE', '/api/admin/products/' + id, { jar })).status, 200);
  assert.equal((await call('GET', '/api/products')).data.products.some((p) => p.id === id), false);

  const stats = await call('GET', '/api/admin/stats', { jar });
  assert.ok(stats.data.orders >= 2 && stats.data.revenue > 0);
  const audit = await call('GET', '/api/admin/audit', { jar });
  const actions = audit.data.entries.map((e) => e.action);
  for (const a of ['admin_login', 'order_status', 'product_added', 'product_edited', 'product_removed', 'order_placed', 'admin_login_failed']) {
    assert.ok(actions.includes(a), 'audit log should contain ' + a);
  }
});

test('requests from other sites or without JSON are blocked', async () => {
  const jar = {};
  await call('POST', '/api/auth/login', { jar, body: { uid: 'ravi@example.com', password: 'Str0ng-pass-1' } });
  const evil = await call('POST', '/api/auth/logout', { jar, headers: { origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
  assert.equal((await call('GET', '/api/auth/me', { jar })).data.user.uid, 'ravi@example.com', 'still logged in after the blocked request');
  const res = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { 'content-type': 'text/plain', cookie: jar.cookie }, body: 'x' });
  assert.equal(res.status, 415);
});

test('changing the password signs out other devices', async () => {
  const a = {}, b = {};
  await call('POST', '/api/auth/login', { jar: a, body: { uid: 'ravi@example.com', password: 'Str0ng-pass-1' } });
  await call('POST', '/api/auth/login', { jar: b, body: { uid: 'ravi@example.com', password: 'Str0ng-pass-1' } });
  assert.equal((await call('POST', '/api/auth/password', { jar: a, body: { current: 'wrong-wrong-1', next: 'N3w-strong-pass' } })).status, 401);
  assert.equal((await call('POST', '/api/auth/password', { jar: a, body: { current: 'Str0ng-pass-1', next: 'N3w-strong-pass' } })).status, 200);
  assert.equal((await call('GET', '/api/auth/me', { jar: b })).data.user, null, 'other device is signed out');
  assert.ok((await call('GET', '/api/auth/me', { jar: a })).data.user, 'this device stays signed in');
  assert.equal((await call('POST', '/api/auth/login', { body: { uid: 'ravi@example.com', password: 'N3w-strong-pass' } })).status, 200);
});

test('logout ends the session on the server', async () => {
  const jar = {};
  await call('POST', '/api/auth/login', { jar, body: { uid: 'ravi@example.com', password: 'N3w-strong-pass' } });
  const old = jar.cookie;
  await call('POST', '/api/auth/logout', { jar, body: {} });
  assert.equal((await call('GET', '/api/auth/me', { jar: { cookie: old } })).data.user, null, 'old cookie is dead even if someone kept it');
});

test('security headers are present', async () => {
  const res = await fetch(base + '/api/products');
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('cache-control'), 'no-store');
});
