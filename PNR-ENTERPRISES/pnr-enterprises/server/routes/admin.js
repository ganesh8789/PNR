const express = require('express');
const { z } = require('zod');
const cfg = require('../config');
const sec = require('../security');
const { HttpError, asyncH, parse, productOut, ordersOut, orderIdFromCode, orderCode } = require('../util');

module.exports = function adminRoutes(db) {
  const r = express.Router();
  r.use(sec.requireRole('admin'));

  const money = z.number().positive('Price must be more than 0.').max(1000000);
  const productBase = z.object({
    name: z.string().trim().min(1).max(80), category: z.string().trim().min(1).max(40),
    icon: z.string().trim().min(1).max(8), unit: z.string().trim().min(1).max(30),
    price: money, wholesalePrice: money, moq: z.number().int().min(1).max(100000),
    stock: z.number().int().min(0).max(10000000)
  });
  const createSchema = productBase.refine((p) => p.wholesalePrice <= p.price, { message: 'Wholesale price cannot be higher than the retail price.', path: ['wholesalePrice'] });
  const patchSchema = productBase.partial();
  const statusSchema = z.object({ status: z.enum(cfg.statuses) });
  const paise = (n) => Math.round(n * 100);

  r.get('/stats', asyncH(async (req, res) => {
    const t = (await db.query(`SELECT COUNT(*) AS n, COALESCE(SUM(total_paise),0) AS rev,
      COALESCE(SUM(CASE WHEN mode='wholesale' THEN total_paise END),0) AS wrev,
      COALESCE(SUM(CASE WHEN status != 'Delivered' THEN 1 END),0) AS open FROM orders`)).rows[0];
    const low = (await db.query('SELECT * FROM products WHERE active = TRUE AND stock < $1 ORDER BY stock, name', [cfg.lowStock])).rows;
    const openRows = (await db.query(`SELECT o.*, u.name AS customer_name, u.uid AS customer_uid FROM orders o JOIN users u ON u.id = o.user_id
      WHERE o.status != 'Delivered' ORDER BY o.id DESC LIMIT 6`)).rows;
    res.json({ orders: Number(t.n), revenue: Number(t.rev) / 100, wholesaleRevenue: Number(t.wrev) / 100,
      openOrders: Number(t.open), lowStock: low.map((p) => productOut(p, true)), openList: await ordersOut(db, openRows, true) });
  }));

  r.get('/orders', asyncH(async (req, res) => {
    const rows = (await db.query(`SELECT o.*, u.name AS customer_name, u.uid AS customer_uid FROM orders o JOIN users u ON u.id = o.user_id
      ORDER BY o.id DESC LIMIT 500`)).rows;
    res.json({ orders: await ordersOut(db, rows, true) });
  }));

  r.patch('/orders/:code', asyncH(async (req, res) => {
    const id = orderIdFromCode(req.params.code);
    const { status } = parse(statusSchema, req.body);
    const result = id ? await db.query('UPDATE orders SET status = $1 WHERE id = $2 RETURNING id', [status, id]) : { rowCount: 0 };
    if (!result.rowCount) throw new HttpError(404, 'Order not found.');
    await sec.audit(db, req, req.user.id, 'order_status', `${orderCode(id)} -> ${status}`);
    res.json({ ok: true });
  }));

  r.get('/products', asyncH(async (req, res) => {
    const rows = (await db.query('SELECT * FROM products WHERE active = TRUE ORDER BY category, name')).rows;
    res.json({ products: rows.map((p) => productOut(p, true)) });
  }));

  r.post('/products', asyncH(async (req, res) => {
    const p = parse(createSchema, req.body), now = Date.now();
    const result = await db.query(`INSERT INTO products (name, category, icon, unit, price_paise, wholesale_price_paise, moq, stock, active, created_at, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,$9,$9) RETURNING *`,
      [p.name, p.category, p.icon, p.unit, paise(p.price), paise(p.wholesalePrice), p.moq, p.stock, now]);
    await sec.audit(db, req, req.user.id, 'product_added', p.name);
    res.status(201).json({ product: productOut(result.rows[0], true) });
  }));

  r.patch('/products/:id', asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const cur = Number.isInteger(id) ? (await db.query('SELECT * FROM products WHERE id = $1 AND active = TRUE', [id])).rows[0] : null;
    if (!cur) throw new HttpError(404, 'Product not found.');
    const b = parse(patchSchema, req.body);
    const next = {
      name: b.name ?? cur.name, category: b.category ?? cur.category, icon: b.icon ?? cur.icon, unit: b.unit ?? cur.unit,
      price_paise: b.price !== undefined ? paise(b.price) : cur.price_paise,
      wholesale_price_paise: b.wholesalePrice !== undefined ? paise(b.wholesalePrice) : cur.wholesale_price_paise,
      moq: b.moq ?? cur.moq, stock: b.stock ?? cur.stock
    };
    if (next.wholesale_price_paise > next.price_paise) throw new HttpError(400, 'Wholesale price cannot be higher than the retail price.');
    const result = await db.query(`UPDATE products SET name=$1,category=$2,icon=$3,unit=$4,price_paise=$5,wholesale_price_paise=$6,moq=$7,stock=$8,updated_at=$9
      WHERE id=$10 RETURNING *`,
      [next.name, next.category, next.icon, next.unit, next.price_paise, next.wholesale_price_paise, next.moq, next.stock, Date.now(), id]);
    await sec.audit(db, req, req.user.id, 'product_edited', `${next.name} (${Object.keys(b).join(', ')})`);
    res.json({ product: productOut(result.rows[0], true) });
  }));

  r.delete('/products/:id', asyncH(async (req, res) => {
    const id = Number(req.params.id);
    const cur = Number.isInteger(id) ? (await db.query('SELECT name FROM products WHERE id = $1 AND active = TRUE', [id])).rows[0] : null;
    if (!cur) throw new HttpError(404, 'Product not found.');
    await db.query('UPDATE products SET active = FALSE, updated_at = $1 WHERE id = $2', [Date.now(), id]);
    await sec.audit(db, req, req.user.id, 'product_removed', cur.name);
    res.json({ ok: true });
  }));

  r.get('/audit', asyncH(async (req, res) => {
    const rows = (await db.query(`SELECT a.id, a.action, a.detail, a.ip, a.created_at AS "createdAt", u.name AS "userName"
      FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 100`)).rows;
    res.json({ entries: rows });
  }));

  return r;
};
