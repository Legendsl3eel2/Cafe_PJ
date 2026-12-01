'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { openDatabase } = require('./db');
const config = require('./config');
const auth = require('./auth');
const { HttpError, createOrder, getTrackedOrder, listKitchenOrders, updateOrderStatus } = require('./orders');

const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']], ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/kitchen', ['kitchen.html', 'text/html; charset=utf-8']], ['/kitchen.html', ['kitchen.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']], ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/kitchen.js', ['kitchen.js', 'text/javascript; charset=utf-8']]
]);

function createApp(options = {}) {
  const settings = { ...config, ...options };
  const db = options.db || openDatabase(settings.dbPath, settings);
  const root = path.resolve(settings.rootDir || config.rootDir);

  async function readJson(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > settings.maxBodyBytes) throw new HttpError(413, 'Request body too large');
      chunks.push(chunk);
    }
    if (!size) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new HttpError(400, 'Invalid JSON'); }
  }

  function send(response, status, payload, headers = {}) {
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', ...headers
    });
    response.end(JSON.stringify(payload));
  }

  async function handler(request, response) {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'same-origin');
    let url;
    try { url = new URL(request.url, 'http://localhost'); }
    catch { return send(response, 400, { error: 'Bad request' }); }
    const pathname = url.pathname;
    try {
      if (pathname.startsWith('/api/')) {
        if (request.method === 'GET' && pathname === '/api/health') return send(response, 200, { ok: true });
        if (request.method === 'GET' && pathname === '/api/menu') {
          const items = db.prepare('SELECT id,slug,name_th,category,description,base_price_satang,is_available FROM menu_items ORDER BY sort_order,id').all().map((item) => ({
            id: item.id, slug: item.slug, nameTh: item.name_th, category: item.category, description: item.description,
            basePriceSatang: item.base_price_satang, isAvailable: Boolean(item.is_available)
          }));
          const optionsByGroup = {};
          for (const item of db.prepare('SELECT group_name,code,label_th,price_delta_satang,is_default FROM menu_options ORDER BY sort_order,id').all()) {
            (optionsByGroup[item.group_name] ||= []).push({ code: item.code, labelTh: item.label_th, priceDeltaSatang: item.price_delta_satang, isDefault: Boolean(item.is_default) });
          }
          return send(response, 200, { items, options: optionsByGroup });
        }
        if (request.method === 'POST' && pathname === '/api/orders') {
          const body = await readJson(request);
          const headerKey = request.headers['idempotency-key'];
          const bodyKey = body && typeof body === 'object' ? body.idempotencyKey : undefined;
          if (headerKey !== undefined && typeof bodyKey === 'string' && headerKey !== bodyKey) throw new HttpError(400, 'Idempotency keys do not match');
          const key = bodyKey !== undefined ? bodyKey : headerKey;
          const result = createOrder(db, body, key);
          return send(response, result.status, result.body);
        }
        const trackingMatch = /^\/api\/orders\/([^/]+)$/.exec(pathname);
        if (request.method === 'GET' && trackingMatch) {
          let code;
          try { code = decodeURIComponent(trackingMatch[1]); } catch { throw new HttpError(404, 'Order not found'); }
          const order = getTrackedOrder(db, code, url.searchParams.get('token'));
          return send(response, 200, { order });
        }
        if (request.method === 'POST' && pathname === '/api/auth/login') {
          const result = auth.login(db, await readJson(request), settings.sessionTtlSeconds);
          return send(response, 200, { user: result.user }, { 'Set-Cookie': `kitchen_session=${encodeURIComponent(result.token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${settings.sessionTtlSeconds}` });
        }
        if (request.method === 'POST' && pathname === '/api/auth/logout') {
          auth.logout(db, auth.cookieToken(request));
          return send(response, 200, { ok: true }, { 'Set-Cookie': 'kitchen_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
        }
        if (request.method === 'GET' && pathname === '/api/auth/me') {
          const user = auth.getSessionUser(db, auth.cookieToken(request));
          if (!user) return send(response, 401, { authenticated: false, error: 'Unauthorized' });
          return send(response, 200, { authenticated: true, user: { username: user.username, displayName: user.displayName } });
        }
        if (pathname === '/api/kitchen/orders' && request.method === 'GET') {
          if (!auth.getSessionUser(db, auth.cookieToken(request))) return send(response, 401, { error: 'Unauthorized' });
          const status = url.searchParams.has('status') ? url.searchParams.get('status') : undefined;
          return send(response, 200, { orders: listKitchenOrders(db, status) });
        }
        const statusMatch = /^\/api\/kitchen\/orders\/([^/]+)\/status$/.exec(pathname);
        if (statusMatch && request.method === 'PATCH') {
          if (!auth.getSessionUser(db, auth.cookieToken(request))) return send(response, 401, { error: 'Unauthorized' });
          const rawId = statusMatch[1];
          if (!/^\d+$/.test(rawId)) throw new HttpError(400, 'Invalid order id');
          const order = updateOrderStatus(db, Number(rawId), (await readJson(request)).status);
          return send(response, 200, { order });
        }
        return send(response, 404, { error: 'Not found' });
      }

      if (request.method === 'GET' && staticFiles.has(pathname)) {
        const [filename, contentType] = staticFiles.get(pathname);
        const filePath = path.resolve(root, filename);
        if (!filePath.startsWith(`${root}${path.sep}`) && filePath !== root) return send(response, 404, { error: 'Not found' });
        let content;
        try { content = fs.readFileSync(filePath); } catch { return send(response, 404, { error: 'Not found' }); }
        response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
        return response.end(content);
      }
      return send(response, 404, { error: 'Not found' });
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error('Request failed:', error.message);
      if (!response.headersSent) send(response, status, { error: status === 500 ? 'Internal server error' : error.message });
      else response.destroy();
    }
  }
  handler.db = db;
  return handler;
}

function startServer(options = {}) {
  const handler = createApp(options);
  const server = http.createServer(handler);
  const settings = { ...config, ...options };
  server.listen(settings.port, settings.host);
  server.db = handler.db;
  return server;
}

if (require.main === module) {
  const server = startServer();
  server.on('listening', () => console.log(`Drink ordering server listening on http://${config.host}:${server.address().port}`));
  server.on('error', (error) => { console.error(error); process.exitCode = 1; });
}

module.exports = { createApp, startServer };
