'use strict';

const crypto = require('node:crypto');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const STATUSES = ['pending', 'preparing', 'ready', 'completed', 'cancelled'];
const TRANSITIONS = { pending: ['preparing', 'cancelled'], preparing: ['ready', 'cancelled'], ready: ['completed'], completed: [], cancelled: [] };

function object(value) { return value && typeof value === 'object' && !Array.isArray(value); }
function trimString(value, field, min, max, optional = false) {
  if (value === undefined && optional) return '';
  if (typeof value !== 'string') throw new HttpError(400, `Invalid ${field}`);
  const result = value.trim();
  if (result.length < min || result.length > max) throw new HttpError(400, `Invalid ${field}`);
  return result;
}
function normalizeOrder(db, body, idempotencyKey) {
  if (!object(body)) throw new HttpError(400, 'Invalid request body');
  if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 8 || idempotencyKey.length > 128 || !/^[A-Za-z0-9_-]+$/.test(idempotencyKey)) throw new HttpError(400, 'Invalid idempotency key');
  const customerName = trimString(body.customerName, 'customerName', 1, 60);
  const note = trimString(body.note, 'note', 0, 200, true);
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 30) throw new HttpError(400, 'Invalid items');
  const itemQuery = db.prepare('SELECT id, name_th, base_price_satang FROM menu_items WHERE id = ? AND is_available = 1');
  const optionQuery = db.prepare('SELECT code, label_th, price_delta_satang, is_default FROM menu_options WHERE group_name = ? AND code = ?');
  const defaultQuery = db.prepare('SELECT code, label_th, price_delta_satang FROM menu_options WHERE group_name = ? AND is_default = 1');
  const normalizedItems = body.items.map((raw) => {
    if (!object(raw) || !Number.isSafeInteger(raw.menuItemId) || raw.menuItemId < 1 || !Number.isInteger(raw.quantity) || raw.quantity < 1 || raw.quantity > 20) throw new HttpError(400, 'Invalid order item');
    const menuItem = itemQuery.get(raw.menuItemId);
    if (!menuItem) throw new HttpError(400, 'Menu item unavailable');
    const normalizedOptions = {};
    let unit = menuItem.base_price_satang;
    for (const group of ['temperature', 'size', 'sweetness']) {
      const selected = raw[group] === undefined ? defaultQuery.get(group) : optionQuery.get(group, raw[group]);
      if (!selected) throw new HttpError(400, `Invalid ${group}`);
      normalizedOptions[group] = { code: selected.code, labelTh: selected.label_th, priceDeltaSatang: selected.price_delta_satang };
      unit += selected.price_delta_satang;
    }
    const toppings = raw.toppings === undefined ? [] : raw.toppings;
    if (!Array.isArray(toppings) || toppings.length > 10 || toppings.some((v) => typeof v !== 'string') || new Set(toppings).size !== toppings.length) throw new HttpError(400, 'Invalid toppings');
    normalizedOptions.toppings = toppings.map((code) => {
      const option = optionQuery.get('topping', code);
      if (!option) throw new HttpError(400, 'Invalid topping');
      unit += option.price_delta_satang;
      return { code: option.code, labelTh: option.label_th, priceDeltaSatang: option.price_delta_satang };
    });
    const lineTotal = unit * raw.quantity;
    if (!Number.isSafeInteger(unit) || unit < 0 || !Number.isSafeInteger(lineTotal)) throw new HttpError(400, 'Order total out of range');
    return { menuItemId: menuItem.id, itemNameTh: menuItem.name_th, quantity: raw.quantity, unitPriceSatang: unit, lineTotalSatang: lineTotal, options: normalizedOptions };
  });
  const totalSatang = normalizedItems.reduce((sum, item) => sum + item.lineTotalSatang, 0);
  if (!Number.isSafeInteger(totalSatang)) throw new HttpError(400, 'Order total out of range');
  return { idempotencyKey, customerName, note, totalSatang, items: normalizedItems };
}

function readOrder(db, id, includeToken = false) {
  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!row) return null;
  const items = db.prepare('SELECT id, menu_item_id, item_name_th, quantity, unit_price_satang, line_total_satang, options_json FROM order_items WHERE order_id = ? ORDER BY id').all(id).map((item) => ({
    id: item.id, menuItemId: item.menu_item_id, itemNameTh: item.item_name_th, quantity: item.quantity,
    unitPriceSatang: item.unit_price_satang, lineTotalSatang: item.line_total_satang, options: JSON.parse(item.options_json)
  }));
  const order = {
    id: row.id, orderCode: row.order_code, customerName: row.customer_name, note: row.note,
    status: row.status, totalSatang: row.total_satang, createdAt: row.created_at, updatedAt: row.updated_at, items
  };
  if (includeToken) order.trackingToken = row.tracking_token;
  return order;
}

function createOrder(db, body, key) {
  const normalized = normalizeOrder(db, body, key);
  const requestHash = crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare('SELECT id, request_hash FROM orders WHERE idempotency_key = ?').get(key);
    if (existing) {
      db.exec('COMMIT');
      if (existing.request_hash !== requestHash) throw new HttpError(409, 'Idempotency key already used with a different request');
      return { status: 200, body: { deduplicated: true, order: readOrder(db, existing.id, true) } };
    }
    const now = new Date().toISOString();
    const token = crypto.randomBytes(24).toString('base64url');
    const result = db.prepare(`INSERT INTO orders (order_code,tracking_token,idempotency_key,request_hash,customer_name,note,total_satang,created_at,updated_at)
      VALUES ('PENDING',?,?,?,?,?,?,?,?)`).run(token, key, requestHash, normalized.customerName, normalized.note, normalized.totalSatang, now, now);
    const id = Number(result.lastInsertRowid);
    const orderCode = `ORD-${String(id).padStart(4, '0')}`;
    db.prepare('UPDATE orders SET order_code = ? WHERE id = ?').run(orderCode, id);
    const insertItem = db.prepare('INSERT INTO order_items (order_id,menu_item_id,item_name_th,quantity,unit_price_satang,line_total_satang,options_json) VALUES (?,?,?,?,?,?,?)');
    for (const item of normalized.items) insertItem.run(id, item.menuItemId, item.itemNameTh, item.quantity, item.unitPriceSatang, item.lineTotalSatang, JSON.stringify(item.options));
    db.exec('COMMIT');
    return { status: 201, body: { deduplicated: false, order: readOrder(db, id, true) } };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
}

function safeEqualString(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function getTrackedOrder(db, code, token) {
  const row = db.prepare('SELECT id, tracking_token FROM orders WHERE order_code = ?').get(code);
  if (!row) throw new HttpError(404, 'Order not found');
  if (!safeEqualString(row.tracking_token, token)) throw new HttpError(403, 'Forbidden');
  return readOrder(db, row.id);
}

function listKitchenOrders(db, status) {
  if (status !== undefined && !STATUSES.includes(status)) throw new HttpError(400, 'Invalid status');
  const rows = status === undefined
    ? db.prepare('SELECT id FROM orders ORDER BY id DESC').all()
    : db.prepare('SELECT id FROM orders WHERE status = ? ORDER BY id DESC').all(status);
  return rows.map((row) => readOrder(db, row.id));
}

function updateOrderStatus(db, id, status) {
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'Invalid order id');
  if (!STATUSES.includes(status)) throw new HttpError(400, 'Invalid status');
  const current = db.prepare('SELECT status FROM orders WHERE id = ?').get(id);
  if (!current) throw new HttpError(404, 'Order not found');
  if (!TRANSITIONS[current.status].includes(status)) throw new HttpError(409, 'Invalid status transition');
  db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(status, new Date().toISOString(), id);
  return readOrder(db, id);
}

module.exports = { HttpError, createOrder, getTrackedOrder, listKitchenOrders, updateOrderStatus, STATUSES };
