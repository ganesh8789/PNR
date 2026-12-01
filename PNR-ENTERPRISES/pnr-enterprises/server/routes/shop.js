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
    items: z.array(z.object({ productId: z.number().int().positive(), qty: z.number().int().min(1).max(100000) })).min(1, 'Your cart is empty.').max(80),
    address: z.string().trim().min(8, 'Enter a full delivery address.').max(300),
    payment: z.string().max(40)
  });

  r.get('/config', (req, res) => {
    const p = cfg.pricing, rs = (x) => x / 100;
    res.json({
      pricing: {
        retail: { freeAbove: rs(p.retail.freeAbove), fee: rs(p.retail.fee) },
        wholesale: { freeAbove: rs(p.wholesale.freeAbove), fee: rs(p.wholesale.fee), minOrder: rs(p.wholesale.minOrder) }
      },
      payments: cfg.payments, statuses: cfg.statuses, categories: CATEGORIES, lowStock: cfg.lowStock
    });
  });

  r.get('/products', asyncH(async (req, res) => {
    const rows = (await db.query('SELECT * FROM products WHERE active = TRUE ORDER BY category, name')).rows;
    res.json({ products: rows.map((p) => productOut(p, false)) });
  }));

  r.get('/orders/mine', sec.requireRole('customer'), asyncH(async (req, res) => {
    const rows = (await db.query('SELECT * FROM orders WHERE user_id=$1 ORDER BY id DESC LIMIT 100', [req.user.id])).rows;
    res.json({ orders: await ordersOut(db, rows, false) });
  }));

  r.post('/orders', sec.requireRole('customer'), asyncH(async (req, res) => {
    const b = parse(orderSchema, req.body);
    if (!cfg.payments[b.mode].includes(b.payment)) throw new HttpError(400, 'Pick one of the payment options shown.');
    if (b.mode === 'wholesale' && cfg.wholesaleBusinessOnly && req.user.account_type !== 'Business') {
      throw new HttpError(403, 'Wholesale orders need a Business account.');
    }
    const qtyById = new Map();
    for (const item of b.items) qtyById.set(item.productId, (qtyById.get(item.productId) || 0) + item.qty);

    const id = await db.transaction(async (tx) => {
      const lines = [];
      let subtotal = 0;
      for (const [productId, qty] of qtyById) {
        const p = (await tx.query('SELECT * FROM products WHERE id=$1 AND active=TRUE FOR UPDATE', [productId])).rows[0];
        if (!p) throw new HttpError(409, 'An item in your cart is no longer sold. Remove it and try again.');
        if (b.mode === 'wholesale' && qty < p.moq) throw new HttpError(422, `${p.name}: wholesale needs at least ${p.moq} units.`);
        const price = b.mode === 'wholesale' ? p.wholesale_price_paise : p.price_paise;
        const stockUpdate = await tx.query('UPDATE products SET stock=stock-$1,updated_at=$2 WHERE id=$3 AND stock >= $1 RETURNING id', [qty, Date.now(), productId]);
        if (!stockUpdate.rowCount) throw new HttpError(409, `${p.name}: only ${p.stock} left in stock.`);
        lines.push({ p, qty, price });
        subtotal += price * qty;
      }
      if (b.mode === 'wholesale' && subtotal < cfg.pricing.wholesale.minOrder) {
        throw new HttpError(422, `Wholesale orders start at ₹${cfg.pricing.wholesale.minOrder / 100}.`);
      }
      const total = bill(b.mode, subtotal);
      const order = await tx.query(`INSERT INTO orders (user_id,mode,subtotal_paise,fee_paise,total_paise,address,payment,status,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'Placed',$8) RETURNING id`,
        [req.user.id, b.mode, total.subtotal, total.fee, total.total, b.address, b.payment, Date.now()]);
      const orderId = order.rows[0].id;
      for (const line of lines) {
        await tx.query('INSERT INTO order_items (order_id,product_id,name,unit,qty,price_paise) VALUES ($1,$2,$3,$4,$5,$6)',
          [orderId, line.p.id, line.p.name, line.p.unit, line.qty, line.price]);
      }
      await tx.query('UPDATE users SET address=$1 WHERE id=$2', [b.address, req.user.id]);
      return orderId;
    });
    const row = (await db.query('SELECT * FROM orders WHERE id=$1', [id])).rows[0];
    await sec.audit(db, req, req.user.id, 'order_placed', 'order ' + id);
    res.status(201).json({ order: (await ordersOut(db, [row], false))[0] });
  }));
  return r;
};
