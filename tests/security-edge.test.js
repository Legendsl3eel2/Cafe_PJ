'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { startServer } = require('../src/server');

async function withServer(run) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drink-order-edge-'));
  const dbPath = path.join(tempDir, 'test.db');
  const server = startServer({
    port: 0,
    host: '127.0.0.1',
    dbPath,
    kitchenUsername: 'barista_demo',
    kitchenPassword: 'demo-kitchen-pass'
  });

  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await run(baseUrl, server.db);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    try { server.db.close(); } catch {}
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

test('menu and kitchen HTML preserve valid UTF-8 Thai text', async () => {
  await withServer(async (baseUrl) => {
    const menuRes = await fetch(`${baseUrl}/api/menu`);
    assert.equal(menuRes.status, 200);
    assert.match(menuRes.headers.get('content-type'), /application\/json; charset=utf-8/i);
    assert.equal(menuRes.headers.get('cache-control'), 'no-store');
    const menu = await menuRes.json();
    assert.equal(menu.items[0].nameTh, 'อเมริกาโน่');
    assert.equal(menu.options.temperature[0].labelTh, 'ร้อน');

    const kitchenHtml = await (await fetch(`${baseUrl}/kitchen`)).text();
    assert.match(kitchenHtml, /หน้าครัว · ร้านชงดี/);
    assert.match(kitchenHtml, /เข้าสู่ระบบพนักงานครัว/);
  });
});

test('POST /api/orders enforces body size limit, JSON validity, key matching, and input bounds', async () => {
  await withServer(async (baseUrl, db) => {
    const menu = await (await fetch(`${baseUrl}/api/menu`)).json();
    const validId = menu.items[0].id;

    // 413 oversized payload (> 65536 bytes)
    const bigPayload = JSON.stringify({
      idempotencyKey: 'oversize_key_1234',
      customerName: 'คุณเอ',
      note: 'x'.repeat(70000),
      items: [{ menuItemId: validId, quantity: 1 }]
    });
    const tooLarge = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: bigPayload
    });
    assert.equal(tooLarge.status, 413);

    // 400 invalid JSON
    const badJson = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-json'
    });
    assert.equal(badJson.status, 400);

    // 400 header/body idempotency key mismatch
    const mismatch = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'key_alpha_1234' },
      body: JSON.stringify({
        idempotencyKey: 'key_beta_1234',
        customerName: 'คุณเอ',
        items: [{ menuItemId: validId, quantity: 1 }]
      })
    });
    assert.equal(mismatch.status, 400);

    // 400 invalid inputs (short key, bad chars, empty name, qty > 20, duplicate toppings, invalid option)
    const invalidBodies = [
      { idempotencyKey: 'short', customerName: 'คุณเอ', items: [{ menuItemId: validId, quantity: 1 }] },
      { idempotencyKey: 'bad key with spaces!', customerName: 'คุณเอ', items: [{ menuItemId: validId, quantity: 1 }] },
      { idempotencyKey: 'valid_key_0001', customerName: '   ', items: [{ menuItemId: validId, quantity: 1 }] },
      { idempotencyKey: 'valid_key_0002', customerName: 'คุณเอ', note: 'a'.repeat(201), items: [{ menuItemId: validId, quantity: 1 }] },
      { idempotencyKey: 'valid_key_0003', customerName: 'คุณเอ', items: [] },
      { idempotencyKey: 'valid_key_0004', customerName: 'คุณเอ', items: [{ menuItemId: validId, quantity: 21 }] },
      { idempotencyKey: 'valid_key_0005', customerName: 'คุณเอ', items: [{ menuItemId: validId, quantity: 1, toppings: ['boba', 'boba'] }] },
      { idempotencyKey: 'valid_key_0006', customerName: 'คุณเอ', items: [{ menuItemId: validId, quantity: 1, temperature: 'lava' }] }
    ];
    for (const body of invalidBodies) {
      const res = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      assert.equal(res.status, 400);
    }

    // 400 unavailable menu item
    db.prepare('UPDATE menu_items SET is_available = 0 WHERE id = ?').run(validId);
    const unavailableRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idempotencyKey: 'valid_key_0007',
        customerName: 'คุณเอ',
        items: [{ menuItemId: validId, quantity: 1 }]
      })
    });
    assert.equal(unavailableRes.status, 400);
  });
});

test('tracking 404, kitchen filter validation, session expiry, and static traversal protections work', async () => {
  await withServer(async (baseUrl, db) => {
    // Unknown order code -> 404
    const notFound = await fetch(`${baseUrl}/api/orders/ORD-9999?token=anything`);
    assert.equal(notFound.status, 404);

    // Path traversal blocked -> 404
    for (const p of ['/..%2Fsrc%2Fserver.js', '/../package.json', '/data/drinks.db', '/.env']) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 404, `Expected 404 for ${p}`);
    }

    // Login, check ?status= filtering & invalid filter, then expire session
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'barista_demo', password: 'demo-kitchen-pass' })
    });
    assert.equal(loginRes.status, 200);
    const cookiePair = loginRes.headers.get('set-cookie').split(';')[0];

    const badFilter = await fetch(`${baseUrl}/api/kitchen/orders?status=invalid`, { headers: { Cookie: cookiePair } });
    assert.equal(badFilter.status, 400);

    const validFilter = await fetch(`${baseUrl}/api/kitchen/orders?status=pending`, { headers: { Cookie: cookiePair } });
    assert.equal(validFilter.status, 200);

    const badId = await fetch(`${baseUrl}/api/kitchen/orders/abc/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
      body: JSON.stringify({ status: 'preparing' })
    });
    assert.equal(badId.status, 400);

    const missingOrder = await fetch(`${baseUrl}/api/kitchen/orders/9999/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
      body: JSON.stringify({ status: 'preparing' })
    });
    assert.equal(missingOrder.status, 404);

    // Force session expiration in DB and verify 401
    db.prepare('UPDATE sessions SET expires_at = ?').run(new Date(Date.now() - 60_000).toISOString());
    const expired = await fetch(`${baseUrl}/api/kitchen/orders`, { headers: { Cookie: cookiePair } });
    assert.equal(expired.status, 401);
  });
});
