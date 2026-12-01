'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

const menu = [
  ['iced-americano', 'อเมริกาโน่', 'กาแฟ', 'เอสเพรสโซ่คั่วกลางเข้ม รสชาติสะอาดสดชื่น', 5500],
  ['latte', 'ลาเต้', 'กาแฟ', 'เอสเพรสโซ่ผสมนมสดเนียนนุ่ม', 6500],
  ['caramel-macchiato', 'คาราเมลมัคคิอาโต้', 'กาแฟ', 'กาแฟนมราดคาราเมลหอมหวาน', 7500],
  ['thai-tea', 'ชาไทย', 'ชา', 'ชาไทยเข้มข้นหอมมัน', 5500],
  ['matcha-latte', 'มัทฉะลาเต้', 'ชา', 'มัทฉะญี่ปุ่นผสมนมสด', 7500],
  ['peach-tea', 'ชาพีช', 'ชา', 'ชาหอมกลิ่นพีช ดื่มสดชื่น', 6000],
  ['fresh-milk-brown-sugar', 'นมสดบราวน์ชูการ์', 'นมและโซดา', 'นมสดหวานหอมบราวน์ชูการ์', 6500],
  ['yuzu-soda', 'ยูซุโซดา', 'นมและโซดา', 'ยูซุหอมสดชื่นผสมโซซ่า', 6500]
];
const options = [
  ['temperature', 'hot', 'ร้อน', -500, 0], ['temperature', 'iced', 'เย็น', 0, 1], ['temperature', 'blended', 'ปั่น', 1000, 0],
  ['size', 'S', 'เล็ก 12oz', 0, 0], ['size', 'M', 'กลาง 16oz', 500, 1], ['size', 'L', 'ใหญ่ 22oz', 1500, 0],
  ['sweetness', '0', 'ไม่หวาน 0%', 0, 0], ['sweetness', '25', 'หวานน้อย 25%', 0, 0], ['sweetness', '50', 'หวานพอดี 50%', 0, 1], ['sweetness', '100', 'หวานปกติ 100%', 0, 0],
  ['topping', 'boba', 'ไข่มุกบราวน์ชูการ์', 1000, 0], ['topping', 'whip', 'วิปครีม', 1500, 0], ['topping', 'extra_shot', 'ช็อตเอสเพรสโซ่เพิ่ม', 1500, 0], ['topping', 'jelly', 'บุกใส', 1000, 0]
];

function openDatabase(dbPath = config.dbPath, credentials = config) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS menu_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, name_th TEXT NOT NULL,
      category TEXT NOT NULL, description TEXT NOT NULL, base_price_satang INTEGER NOT NULL,
      is_available INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS menu_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT, group_name TEXT NOT NULL, code TEXT NOT NULL,
      label_th TEXT NOT NULL, price_delta_satang INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0, UNIQUE(group_name, code)
    );
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, order_code TEXT NOT NULL UNIQUE, tracking_token TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL, customer_name TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', total_satang INTEGER NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      menu_item_id INTEGER NOT NULL REFERENCES menu_items(id), item_name_th TEXT NOT NULL,
      quantity INTEGER NOT NULL, unit_price_satang INTEGER NOT NULL, line_total_satang INTEGER NOT NULL, options_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS kitchen_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, token_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES kitchen_users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS order_items_order_id_idx ON order_items(order_id);
    CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);
  `);
  seed(db, credentials);
  return db;
}

function seed(db, credentials) {
  const insertMenu = db.prepare('INSERT OR IGNORE INTO menu_items (slug,name_th,category,description,base_price_satang,sort_order) VALUES (?,?,?,?,?,?)');
  db.exec('BEGIN IMMEDIATE');
  try {
    menu.forEach((item, index) => insertMenu.run(...item, index));
    const insertOption = db.prepare('INSERT OR IGNORE INTO menu_options (group_name,code,label_th,price_delta_satang,is_default,sort_order) VALUES (?,?,?,?,?,?)');
    const orders = new Map();
    for (const item of options) {
      const sort = orders.get(item[0]) || 0;
      insertOption.run(...item.slice(0, 5), sort);
      orders.set(item[0], sort + 1);
    }
    const existing = db.prepare('SELECT id FROM kitchen_users WHERE username = ?').get(credentials.kitchenUsername);
    if (!existing) {
      const salt = crypto.randomBytes(16);
      const hash = crypto.scryptSync(credentials.kitchenPassword, salt, 64);
      db.prepare('INSERT INTO kitchen_users (username,password_hash,display_name,created_at) VALUES (?,?,?,?)')
        .run(credentials.kitchenUsername, `${salt.toString('hex')}:${hash.toString('hex')}`, 'ทีมบาริสต้าทดลอง', new Date().toISOString());
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

module.exports = { openDatabase };
