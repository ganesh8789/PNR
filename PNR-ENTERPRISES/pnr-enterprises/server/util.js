const cfg = require('./config');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Express 4 does not catch rejected promises, so wrap async handlers.
const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    const i = r.error.issues[0];
    const where = i.path.length ? i.path.join('.') + ': ' : '';
    throw new HttpError(400, where + i.message);
  }
  return r.data;
}

// Accepts an email or an Indian mobile number; returns the canonical form or null.
function normalizeUid(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('@')) {
    return s.length <= 254 && /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(s) ? s : null;
  }
  let d = s.replace(/[\s\-().]/g, '');
  if (/^\+91\d{10}$/.test(d)) d = d.slice(3);
  else if (/^91\d{10}$/.test(d)) d = d.slice(2);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

const COMMON = new Set(['password', 'password1', 'password123', '12345678', '123456789', '1234567890', 'qwerty123', 'qwertyuiop', 'iloveyou', 'admin123', 'admin1234', 'letmein123', 'welcome123']);
function passwordProblem(pw, min) {
  if (typeof pw !== 'string') return 'Enter a password.';
  if (pw.length < min) return `Use at least ${min} characters for the password.`;
  if (pw.length > 128) return 'The password is too long (128 characters at most).';
  if (COMMON.has(pw.toLowerCase()) || /^(.)\1+$/.test(pw)) return 'That password is too easy to guess. Choose a less common one.';
  return null;
}

/* ---- serialisers: paise in the database, rupees in the API ---- */
const rupees = (p) => p / 100;
const orderCode = (id) => 'PNR-' + (1000 + id);
const orderIdFromCode = (code) => {
  const m = /^PNR-(\d{4,})$/.exec(String(code));
  const id = m ? Number(m[1]) - 1000 : NaN;
  return Number.isInteger(id) && id > 0 ? id : null;
};

function productOut(p, admin) {
  const o = {
    id: p.id, name: p.name, category: p.category, icon: p.icon, unit: p.unit,
    price: rupees(p.price_paise), wholesalePrice: rupees(p.wholesale_price_paise), moq: p.moq, stock: p.stock
  };
  if (admin) o.active = !!p.active;
  return o;
}

async function ordersOut(db, rows, withCustomer) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const placeholders = ids.map((_, i) => `$${i + 1}`).join(',');
  const result = await db.query(`SELECT order_id, product_id, name, unit, qty, price_paise FROM order_items WHERE order_id IN (${placeholders})`, ids);
  const items = result.rows;
  const by = new Map();
  for (const it of items) {
    if (!by.has(it.order_id)) by.set(it.order_id, []);
    by.get(it.order_id).push({ productId: it.product_id, name: it.name, unit: it.unit, qty: it.qty, price: rupees(it.price_paise) });
  }
  return rows.map((o) => {
    const out = {
      id: orderCode(o.id), mode: o.mode, status: o.status,
      subtotal: rupees(o.subtotal_paise), fee: rupees(o.fee_paise), total: rupees(o.total_paise),
      address: o.address, payment: o.payment, createdAt: o.created_at, items: by.get(o.id) || []
    };
    if (withCustomer) { out.customerName = o.customer_name; out.customerUid = o.customer_uid; }
    return out;
  });
}

// Delivery fee and totals, always computed on the server.
function bill(mode, subtotalPaise) {
  const p = cfg.pricing[mode];
  const fee = subtotalPaise === 0 ? 0 : subtotalPaise >= p.freeAbove ? 0 : p.fee;
  return { subtotal: subtotalPaise, fee, total: subtotalPaise + fee };
}

module.exports = { HttpError, asyncH, parse, normalizeUid, passwordProblem, rupees, orderCode, orderIdFromCode, productOut, ordersOut, bill };
