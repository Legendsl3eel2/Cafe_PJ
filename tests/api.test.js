'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { startServer } = require('../src/server');

async function withServer(run) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drink-order-test-'));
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

test('health, menu, and static file allowlist work safely', async () => {
  await withServer(async (baseUrl) => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');

    const menuRes = await fetch(`${baseUrl}/api/menu`);
    assert.equal(menuRes.status, 200);
    const menu = await menuRes.json();
    assert.equal(menu.items.length, 8);
    assert.ok(menu.options.temperature.length >= 3);
    assert.ok(menu.options.size.length >= 3);
    assert.ok(menu.options.sweetness.length >= 4);
    assert.ok(menu.options.topping.length >= 4);

    const home = await fetch(`${baseUrl}/`);
    assert.equal(home.status, 200);
    const homeHtml = await home.text();
    assert.match(homeHtml, /สั่งเครื่องดื่ม/);

    const kitchen = await fetch(`${baseUrl}/kitchen`);
    assert.equal(kitchen.status, 200);
    const kitchenHtml = await kitchen.text();
    assert.match(kitchenHtml, /เข้าสู่ระบบพนักงานครัว/);
    assert.doesNotMatch(kitchenHtml, /demo-kitchen-pass/);

    for (const blocked of ['/src/server.js', '/src/db.js', '/GEMINI.md', '/.env.example', '/package.json', '/.team/brief.md']) {
      const res = await fetch(`${baseUrl}${blocked}`);
      assert.equal(res.status, 404, `Expected 404 for ${blocked}`);
    }
  });
});

test('server calculates prices strictly from SQLite and ignores client price tampering', async () => {
  await withServer(async (baseUrl) => {
    const menu = await (await fetch(`${baseUrl}/api/menu`)).json();
    const latte = menu.items.find((i) => i.slug === 'latte');
    assert.ok(latte);

    const key = crypto.randomUUID();
    const res = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({
        idempotencyKey: key,
        customerName: 'คุณทดสอบ',
        note: 'หวานน้อย',
        totalSatang: 1,
        price: 0,
        items: [
          {
            menuItemId: latte.id,
            quantity: 2,
            temperature: 'blended', // +1000
            size: 'L',              // +1500
            sweetness: '25',        // +0
            toppings: ['boba', 'whip'], // +1000 + 1500
            unitPriceSatang: 0,
            lineTotalSatang: 0
          }
        ]
      })
    });

    assert.equal(res.status, 201);
    const payload = await res.json();
    assert.equal(payload.deduplicated, false);
    // 6500 + 1000 + 1500 + 0 + 1000 + 1500 = 11500 per cup * 2 = 23000
    assert.equal(payload.order.items[0].unitPriceSatang, 11500);
    assert.equal(payload.order.items[0].lineTotalSatang, 23000);
    assert.equal(payload.order.totalSatang, 23000);
    assert.match(payload.order.orderCode, /^ORD-\d{4}$/);
  });
});

test('idempotency prevents duplicate sequential and concurrent orders, and rejects mismatched payload with 409', async () => {
  await withServer(async (baseUrl, db) => {
    const menu = await (await fetch(`${baseUrl}/api/menu`)).json();
    const item = menu.items[0];
    const key = crypto.randomUUID();
    const orderBody = {
      idempotencyKey: key,
      customerName: 'คุณบี',
      note: '',
      items: [{ menuItemId: item.id, quantity: 1, temperature: 'iced', size: 'M', sweetness: '50', toppings: [] }]
    };

    const [r1, r2, r3] = await Promise.all([
      fetch(`${baseUrl}/api/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(orderBody) }),
      fetch(`${baseUrl}/api/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(orderBody) }),
      fetch(`${baseUrl}/api/orders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(orderBody) })
    ]);

    const statuses = [r1.status, r2.status, r3.status].sort();
    assert.deepEqual(statuses, [200, 200, 201]);

    const bodies = await Promise.all([r1.json(), r2.json(), r3.json()]);
    const codes = new Set(bodies.map((b) => b.order.orderCode));
    assert.equal(codes.size, 1);

    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM orders').get();
    assert.equal(countRow.cnt, 1);

    const conflictRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...orderBody, customerName: 'เปลี่ยนชื่อ' })
    });
    assert.equal(conflictRes.status, 409);
  });
});

test('kitchen routes require authentication, tracking requires token, and status transitions are enforced', async () => {
  await withServer(async (baseUrl) => {
    assert.equal((await fetch(`${baseUrl}/api/auth/me`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/kitchen/orders`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/kitchen/orders/1/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'preparing' })
    })).status, 401);

    const menu = await (await fetch(`${baseUrl}/api/menu`)).json();
    const created = await (await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idempotencyKey: crypto.randomUUID(),
        customerName: 'คุณซี',
        items: [{ menuItemId: menu.items[0].id, quantity: 1 }]
      })
    })).json();

    const { orderCode, trackingToken, id } = created.order;
    assert.equal((await fetch(`${baseUrl}/api/orders/${orderCode}`)).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/orders/${orderCode}?token=wrong-token`)).status, 403);
    const tracked = await fetch(`${baseUrl}/api/orders/${orderCode}?token=${encodeURIComponent(trackingToken)}`);
    assert.equal(tracked.status, 200);

    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'barista_demo', password: 'wrong' })
    });
    assert.equal(badLogin.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'barista_demo', password: 'demo-kitchen-pass' })
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie');
    assert.match(cookie, /kitchen_session=/);
    assert.match(cookie, /HttpOnly/i);
    const cookiePair = cookie.split(';')[0];

    const listRes = await fetch(`${baseUrl}/api/kitchen/orders`, { headers: { Cookie: cookiePair } });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.orders.length, 1);

    // Invalid jump pending -> completed must fail with 409
    const badJump = await fetch(`${baseUrl}/api/kitchen/orders/${id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
      body: JSON.stringify({ status: 'completed' })
    });
    assert.equal(badJump.status, 409);

    for (const nextStatus of ['preparing', 'ready', 'completed']) {
      const patch = await fetch(`${baseUrl}/api/kitchen/orders/${id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
        body: JSON.stringify({ status: nextStatus })
      });
      assert.equal(patch.status, 200);
      assert.equal((await patch.json()).order.status, nextStatus);
    }

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair }
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await fetch(`${baseUrl}/api/kitchen/orders`, { headers: { Cookie: cookiePair } });
    assert.equal(afterLogout.status, 401);
  });
});
