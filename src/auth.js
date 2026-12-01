'use strict';

const crypto = require('node:crypto');
const { HttpError } = require('./orders');

function digestToken(token) { return crypto.createHash('sha256').update(token).digest('hex'); }

function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const [saltHex, hashHex, extra] = stored.split(':');
  if (extra !== undefined || !/^[a-f0-9]{32}$/i.test(saltHex || '') || !/^[a-f0-9]{128}$/i.test(hashHex || '')) return false;
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64);
  const expected = Buffer.from(hashHex, 'hex');
  return crypto.timingSafeEqual(actual, expected);
}

function login(db, body, ttlSeconds) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.username !== 'string' || typeof body.password !== 'string') throw new HttpError(400, 'Invalid credentials');
  const user = db.prepare('SELECT id, username, password_hash, display_name FROM kitchen_users WHERE username = ?').get(body.username.trim());
  if (!user || !verifyPassword(body.password, user.password_hash)) throw new HttpError(401, 'Unauthorized');
  const token = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  db.prepare('INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)')
    .run(digestToken(token), user.id, new Date(now.getTime() + ttlSeconds * 1000).toISOString(), now.toISOString());
  return { token, user: { username: user.username, displayName: user.display_name } };
}

function cookieToken(request) {
  const header = request.headers.cookie || '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0 || part.slice(0, index).trim() !== 'kitchen_session') continue;
    try { return decodeURIComponent(part.slice(index + 1).trim()); } catch { return ''; }
  }
  return '';
}

function getSessionUser(db, token) {
  if (!token) return null;
  const row = db.prepare(`SELECT u.id, u.username, u.display_name FROM sessions s JOIN kitchen_users u ON u.id=s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`).get(digestToken(token), new Date().toISOString());
  return row ? { id: row.id, username: row.username, displayName: row.display_name } : null;
}

function logout(db, token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digestToken(token));
}

module.exports = { login, cookieToken, getSessionUser, logout };
