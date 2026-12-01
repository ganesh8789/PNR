const express = require('express');
const { z } = require('zod');
const cfg = require('../config');
const sec = require('../security');
const { HttpError, parse, productOut, ordersOut, orderIdFromCode, orderCode } = require('../util');

module.exports = function adminRoutes(db) {
  const r = express.Router();
  r.use(sec.requireRole('admin')); // every route below is admin-only

  const money = z.number().positive('Price must be more than 0.').max(1000000);
  const productBase = z.object({
    name: z.string().trim().min(1).max(80),
    category: z.string().trim().min(1).max(40),
    icon: z.string().trim().min(1).max(8),
    unit: z.string().trim().min(1).max(30),
    price: money,
    wholesalePrice: money,
    moq: z.number().int().min(1).max(100000),
    stock: z.number().int().min(0).max(10000000)
  });
  const createSchema = productBase.refine((p) => p.wholesalePrice <= p.price, { message: 'Wholesale price cannot be higher than the retail price.', path: ['wholesalePrice'] });
  const patchSchema = productBase.partial();
  const statusSchema = z.object({ status: z.enum(cfg.statuses) });
  const paise = (n) => Math.round(n * 100);

  r.get('/stats', (req, res) => {
    const t = db.prepare(`SELECT COUNT(*) AS n,
        COALESCE(SUM(total_paise),0) AS rev,
        COALESCE(SUM(CASE WHEN mode='wholesale' THEN total_paise END),0) AS wrev,
        COALESCE(SUM(CASE WHEN status != 'Delivered' THEN 1 END),0) AS open FROM orders`).get();
    const low = db.prepare('SELECT * FROM products WHERE active = 1 AND stock < ? ORDER BY stock, name').all(cfg.lowStock);
    const openRows = db.prepare(`SELECT o.*, u.name AS customer_name, u.uid AS customer_uid FROM orders o JOIN users u ON u.id = o.user_id
                                 WHERE o.status != 'Delivered' ORDER BY o.id DESC LIMIT 6`).all();
    res.json({
      orders: t.n, revenue: t.rev / 100, wholesaleRevenue: t.wrev / 100, openOrders: t.open,
      lowStock: low.map((p) => productOut(p, true)), openList: ordersOut(db, openRows, true)
    });
  });

  r.get('/orders', (req, res) => {
    const rows = db.prepare(`SELECT o.*, u.name AS customer_name, u.uid AS customer_uid FROM orders o JOIN users u ON u.id = o.user_id
                             ORDER BY o.id DESC LIMIT 500`).all();
    res.json({ orders: ordersOut(db, rows, true) });
  });

  r.patch('/orders/:code', (req, res) => {
    const id = orderIdFromCode(req.params.code);
    const { status } = parse(statusSchema, req.body);
    const info = id ? db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id) : { changes: 0 };
    if (!info.changes) throw new HttpError(404, 'Order not found.');
    sec.audit(db, req, req.user.id, 'order_status', `${orderCode(id)} -> ${status}`);
    res.json({ ok: true });
  });

  r.get('/products', (req, res) => {
    const rows = db.prepare('SELECT * FROM products WHERE active = 1 ORDER BY category, name').all();
    res.json({ products: rows.map((p) => productOut(p, true)) });
  });

  r.post('/products', (req, res) => {
    const p = parse(createSchema, req.body);
    const now = Date.now();
    const info = db.prepare(`INSERT INTO products (name, category, icon, unit, price_paise, wholesale_price_paise, moq, stock, active, created_at, updated_at)
                             VALUES (?,?,?,?,?,?,?,?,1,?,?)`)
      .run(p.name, p.category, p.icon, p.unit, paise(p.price), paise(p.wholesalePrice), p.moq, p.stock, now, now);
    sec.audit(db, req, req.user.id, 'product_added', p.name);
    res.status(201).json({ product: productOut(db.prepare('SELECT * FROM products WHERE id = ?').get(info.lastInsertRowid), true) });
  });

  r.patch('/products/:id', (req, res) => {
    const id = Number(req.params.id);
    const cur = Number.isInteger(id) ? db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(id) : null;
    if (!cur) throw new HttpError(404, 'Product not found.');
    const b = parse(patchSchema, req.body);
    const next = {
      name: b.name ?? cur.name, category: b.category ?? cur.category, icon: b.icon ?? cur.icon, unit: b.unit ?? cur.unit,
      price_paise: b.price !== undefined ? paise(b.price) : cur.price_paise,
      wholesale_price_paise: b.wholesalePrice !== undefined ? paise(b.wholesalePrice) : cur.wholesale_price_paise,
      moq: b.moq ?? cur.moq, stock: b.stock ?? cur.stock
    };
    if (next.wholesale_price_paise > next.price_paise) throw new HttpError(400, 'Wholesale price cannot be higher than the retail price.');
    db.prepare(`UPDATE products SET name=?, category=?, icon=?, unit=?, price_paise=?, wholesale_price_paise=?, moq=?, stock=?, updated_at=? WHERE id=?`)
      .run(next.name, next.category, next.icon, next.unit, next.price_paise, next.wholesale_price_paise, next.moq, next.stock, Date.now(), id);
    sec.audit(db, req, req.user.id, 'product_edited', `${next.name} (${Object.keys(b).join(', ')})`);
    res.json({ product: productOut(db.prepare('SELECT * FROM products WHERE id = ?').get(id), true) });
  });

  // Archive instead of delete, so old orders keep their item history.
  r.delete('/products/:id', (req, res) => {
    const id = Number(req.params.id);
    const cur = Number.isInteger(id) ? db.prepare('SELECT name FROM products WHERE id = ? AND active = 1').get(id) : null;
    if (!cur) throw new HttpError(404, 'Product not found.');
    db.prepare('UPDATE products SET active = 0, updated_at = ? WHERE id = ?').run(Date.now(), id);
    sec.audit(db, req, req.user.id, 'product_removed', cur.name);
    res.json({ ok: true });
  });

  r.get('/audit', (req, res) => {
    const rows = db.prepare(`SELECT a.id, a.action, a.detail, a.ip, a.created_at AS createdAt, u.name AS userName
                             FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 100`).all();
    res.json({ entries: rows });
  });

  return r;
};
