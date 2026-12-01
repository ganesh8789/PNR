const express = require('express');
const { z } = require('zod');
const cfg = require('../config');
const sec = require('../security');
const { HttpError, asyncH, parse, productOut, ordersOut, bill } = require('../util');
const { CATEGORIES } = require('../seed');

module.exports = function shopRoutes(db) {
  const r = express.Router();

  const orderSchema = z.object({
    mode: z.enum(['retail', 'wholesale']),
    items: z.array(z.object({
      productId: z.number().int().positive(),
      qty: z.number().int().min(1).max(100000)
    })).min(1, 'Your cart is empty.').max(80),
    address: z.string().trim().min(8, 'Enter a full delivery address.').max(300),
    payment: z.string().max(40)
  });

  // Fees, minimums and payment options, so the shop screen always shows what the server will charge.
  r.get('/config', (req, res) => {
    const p = cfg.pricing;
    const rs = (x) => x / 100;
    res.json({
      pricing: {
        retail: { freeAbove: rs(p.retail.freeAbove), fee: rs(p.retail.fee) },
        wholesale: { freeAbove: rs(p.wholesale.freeAbove), fee: rs(p.wholesale.fee), minOrder: rs(p.wholesale.minOrder) }
      },
      payments: cfg.payments, statuses: cfg.statuses, categories: CATEGORIES, lowStock: cfg.lowStock
    });
  });

  // Public catalogue: only active products.
  r.get('/products', (req, res) => {
    const rows = db.prepare('SELECT * FROM products WHERE active = 1 ORDER BY category, name').all();
    res.json({ products: rows.map((p) => productOut(p, false)) });
  });

  r.get('/orders/mine', sec.requireRole('customer'), (req, res) => {
    const rows = db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(req.user.id);
    res.json({ orders: ordersOut(db, rows, false) });
  });

  // The server decides every price, fee and stock change. The browser only says what and how many.
  r.post('/orders', sec.requireRole('customer'), asyncH(async (req, res) => {
    const b = parse(orderSchema, req.body);
    if (!cfg.payments[b.mode].includes(b.payment)) throw new HttpError(400, 'Pick one of the payment options shown.');
    if (b.mode === 'wholesale' && cfg.wholesaleBusinessOnly && req.user.account_type !== 'Business') {
      throw new HttpError(403, 'Wholesale orders need a Business account.');
    }

    const qtyById = new Map();
    for (const it of b.items) qtyById.set(it.productId, (qtyById.get(it.productId) || 0) + it.qty);

    const place = db.transaction(() => {
      const lines = [];
      let subtotal = 0;
      for (const [id, qty] of qtyById) {
        const p = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(id);
        if (!p) throw new HttpError(409, 'An item in your cart is no longer sold. Remove it and try again.');
        if (b.mode === 'wholesale' && qty < p.moq) throw new HttpError(422, `${p.name}: wholesale needs at least ${p.moq} units.`);
        const price = b.mode === 'wholesale' ? p.wholesale_price_paise : p.price_paise;
        const upd = db.prepare('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND stock >= ?').run(qty, Date.now(), id, qty);
        if (upd.changes !== 1) throw new HttpError(409, `${p.name}: only ${p.stock} left in stock.`);
        lines.push({ p, qty, price });
        subtotal += price * qty;
      }
      if (b.mode === 'wholesale' && subtotal < cfg.pricing.wholesale.minOrder) {
        throw new HttpError(422, `Wholesale orders start at ₹${cfg.pricing.wholesale.minOrder / 100}.`);
      }
      const t = bill(b.mode, subtotal);
      const info = db.prepare(`INSERT INTO orders (user_id, mode, subtotal_paise, fee_paise, total_paise, address, payment, status, created_at)
                               VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(req.user.id, b.mode, t.subtotal, t.fee, t.total, b.address, b.payment, 'Placed', Date.now());
      const ins = db.prepare('INSERT INTO order_items (order_id, product_id, name, unit, qty, price_paise) VALUES (?,?,?,?,?,?)');
      for (const l of lines) ins.run(info.lastInsertRowid, l.p.id, l.p.name, l.p.unit, l.qty, l.price);
      db.prepare('UPDATE users SET address = ? WHERE id = ?').run(b.address, req.user.id);
      return info.lastInsertRowid;
    });

    const id = place(); // throws (and rolls back stock) on any problem
    const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    sec.audit(db, req, req.user.id, 'order_placed', 'order ' + id);
    res.status(201).json({ order: ordersOut(db, [row], false)[0] });
  }));

  return r;
};
