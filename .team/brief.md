# Task Brief: เว็บสั่งเครื่องดื่มรุ่นทดลอง (Drink Ordering Prototype)

## Goal
สร้างเว็บสั่งเครื่องดื่มรุ่นทดลองใน `C:\Users\l3eer\my-team` ด้วยข้อมูลปลอมทั้งหมด ยังไม่รับเงินจริง และยังไม่ deploy โดย:
- **หน้าลูกค้า (`/`, `./index.html`)**: เขียนทับ `index.html` เดิมที่ root; เลือกเมนูเครื่องดื่ม ปรับแต่งตัวเลือก ใส่ตะกร้า ส่งออเดอร์แบบกันส่งซ้ำ และติดตามสถานะออเดอร์
- **หน้าครัว (`/kitchen`, `./kitchen.html`)**: ต้องเข้าสู่ระบบก่อนจึงจะดูและเปลี่ยนสถานะออเดอร์ได้
- **Backend & SQLite (`src/`, `data/drinks.db`)**: เก็บเมนู ออเดอร์ ผู้ใช้ครัว และ session ใน SQLite คำนวณราคาทั้งหมดฝั่ง server และป้องกันออเดอร์ซ้ำระดับ transaction

## Roles & File Ownership
- **Builder (Codex)**: สร้างเฉพาะ Backend และ Database:
  - `package.json`, `.env.example`, `src/config.js`, `src/db.js`, `src/auth.js`, `src/orders.js`, `src/server.js`
  - **ห้าม** แก้ไขไฟล์ฝั่ง Frontend (`index.html`, `kitchen.html`, `styles.css`, `app.js`, `kitchen.js`) และ **ห้าม** แก้ไข `tests/`
- **Leader (Gemini)**:
  - สร้าง Frontend (`index.html`, `kitchen.html`, `styles.css`, `app.js`, `kitchen.js`) ตาม API Contract ด้านล่าง
  - รันการตรวจสอบอัตโนมัติ รีวิวโค้ดและหลักฐานจาก QA
- **QA (Codex)**:
  - ทดสอบทุกความต้องการและ edge cases ทั้ง backend และ frontend
  - ตรวจสอบความปลอดภัย (input validation, authorization, client price tampering, duplicate submissions, path traversal / static file exposure, XSS, exposed secrets)
  - เขียนได้เฉพาะใน `tests/` และ `.team/test-report.md` ห้ามแก้ product code

## Technical Stack & Constraints
- ใช้ **Node.js v24 built-in modules** (`node:http`, `node:sqlite`, `node:crypto`, `node:fs`, `node:path`, `node:test`) โดย **ไม่มี runtime dependencies ภายนอก** (เพื่อไม่ต้องติดตั้ง package เพิ่มโดยไม่จำเป็นและลดความเสี่ยง supply chain)
- ห้าม hardcode secret/รหัสผ่านจริงใน frontend หรือในโค้ดที่ commit; ใช้ข้อมูลจำลองและอ่านค่าจาก environment variables (`.env.example` แสดงตัวอย่างเท่านั้น)
- เงินทั้งหมดคำนวณและเก็บเป็นจำนวนเต็มหน่วย **สตางค์** (`*_satang`, 100 สตางค์ = 1 บาท) เพื่อหลีกเลี่ยงปัญหา floating-point

---

## Database Schema (`src/db.js`)
เปิด `PRAGMA foreign_keys = ON;`, `PRAGMA journal_mode = WAL;`, `PRAGMA busy_timeout = 5000;`

1. **`menu_items`**:
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`
   - `slug TEXT NOT NULL UNIQUE`
   - `name_th TEXT NOT NULL`
   - `category TEXT NOT NULL` (`กาแฟ`, `ชา`, `นมและโซดา`)
   - `description TEXT NOT NULL`
   - `base_price_satang INTEGER NOT NULL`
   - `is_available INTEGER NOT NULL DEFAULT 1`
   - `sort_order INTEGER NOT NULL DEFAULT 0`
2. **`menu_options`**:
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`
   - `group_name TEXT NOT NULL` (`temperature` | `size` | `sweetness` | `topping`)
   - `code TEXT NOT NULL`
   - `label_th TEXT NOT NULL`
   - `price_delta_satang INTEGER NOT NULL DEFAULT 0`
   - `is_default INTEGER NOT NULL DEFAULT 0`
   - `sort_order INTEGER NOT NULL DEFAULT 0`
   - `UNIQUE(group_name, code)`
3. **`orders`**:
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`
   - `order_code TEXT NOT NULL UNIQUE` (เช่น `ORD-0001`)
   - `tracking_token TEXT NOT NULL`
   - `idempotency_key TEXT NOT NULL UNIQUE`
   - `request_hash TEXT NOT NULL`
   - `customer_name TEXT NOT NULL`
   - `note TEXT NOT NULL DEFAULT ''`
   - `status TEXT NOT NULL DEFAULT 'pending'` (`pending` | `preparing` | `ready` | `completed` | `cancelled`)
   - `total_satang INTEGER NOT NULL`
   - `created_at TEXT NOT NULL`
   - `updated_at TEXT NOT NULL`
4. **`order_items`**:
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`
   - `order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE`
   - `menu_item_id INTEGER NOT NULL REFERENCES menu_items(id)`
   - `item_name_th TEXT NOT NULL`
   - `quantity INTEGER NOT NULL`
   - `unit_price_satang INTEGER NOT NULL`
   - `line_total_satang INTEGER NOT NULL`
   - `options_json TEXT NOT NULL`
5. **`kitchen_users`**:
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`
   - `username TEXT NOT NULL UNIQUE`
   - `password_hash TEXT NOT NULL` (`saltHex:scryptHex`)
   - `display_name TEXT NOT NULL`
   - `created_at TEXT NOT NULL`
6. **`sessions`**:
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`
   - `token_hash TEXT NOT NULL UNIQUE` (SHA-256 hex)
   - `user_id INTEGER NOT NULL REFERENCES kitchen_users(id) ON DELETE CASCADE`
   - `expires_at TEXT NOT NULL`
   - `created_at TEXT NOT NULL`

### Seed Data (Fake / Idempotent)
- **เมนู 8 รายการ**:
  1. `iced-americano` — อเมริกาโน่ (`กาแฟ`, 5500 สตางค์)
  2. `latte` — ลาเต้ (`กาแฟ`, 6500 สตางค์)
  3. `caramel-macchiato` — คาราเมลมัคคิอาโต้ (`กาแฟ`, 7500 สตางค์)
  4. `thai-tea` — ชาไทย (`ชา`, 5500 สตางค์)
  5. `matcha-latte` — มัทฉะลาเต้ (`ชา`, 7500 สตางค์)
  6. `peach-tea` — ชาพีช (`ชา`, 6000 สตางค์)
  7. `fresh-milk-brown-sugar` — นมสดบราวน์ชูการ์ (`นมและโซดา`, 6500 สตางค์)
  8. `yuzu-soda` — ยูซุโซดา (`นมและโซดา`, 6500 สตางค์)
- **ตัวเลือก (`menu_options`)**:
  - `temperature`: `hot` (ร้อน, `-500`), `iced` (เย็น, `0`, default), `blended` (ปั่น, `+1000`)
  - `size`: `S` (เล็ก 12oz, `0`), `M` (กลาง 16oz, `+500`, default), `L` (ใหญ่ 22oz, `+1500`)
  - `sweetness`: `0` (ไม่หวาน 0%, `0`), `25` (หวานน้อย 25%, `0`), `50` (หวานพอดี 50%, `0`, default), `100` (หวานปกติ 100%, `0`)
  - `topping`: `boba` (ไข่มุกบราวน์ชูการ์, `+1000`), `whip` (วิปครีม, `+1500`), `extra_shot` (ช็อตเอสเพรสโซ่เพิ่ม, `+1500`), `jelly` (บุกใส, `+1000`)
- **ผู้ใช้ครัวทดลอง**:
  - อ่าน `KITCHEN_USERNAME` (default `'barista_demo'`) และ `KITCHEN_PASSWORD` (default `'demo-kitchen-pass'`) จาก config/env และ hash ด้วย `crypto.scryptSync` + random 16-byte salt

---

## API & Data Contract

### Common Rules
- ทุก response ที่เป็น API ส่ง `Content-Type: application/json; charset=utf-8` และ `Cache-Control: no-store`
- Security headers ทุก response: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`
- จำกัดขนาด request body ไม่เกิน `65536` bytes (64 KB); เกินคืน `413`
- Static file allowlist บน `src/server.js`:
  - `GET /` หรือ `GET /index.html` → `./index.html`
  - `GET /kitchen` หรือ `GET /kitchen.html` → `./kitchen.html`
  - `GET /styles.css` → `./styles.css`
  - `GET /app.js` → `./app.js`
  - `GET /kitchen.js` → `./kitchen.js`
  - path อื่นที่ไม่ตรงกับ allowlist หรือ `/api/*` → คืน `404` (ห้ามเสิร์ฟ `src/`, `data/`, `.env`, `GEMINI.md`, `.team/`, `package.json`)
- Module export: `src/server.js` ต้อง export `createApp(options)` / `startServer(options)` เพื่อใช้ใน automated tests ได้โดยไม่ติด port ชน และรัน `startServer()` เฉพาะเมื่อรันไฟล์นี้โดยตรง (`require.main === module`)

### 1. `GET /api/health`
- Response `200`: `{ "ok": true }`

### 2. `GET /api/menu`
- Response `200`:
```json
{
  "items": [
    {
      "id": 1,
      "slug": "iced-americano",
      "nameTh": "อเมริกาโน่",
      "category": "กาแฟ",
      "description": "เอสเพรสโซ่คั่วกลางเข้ม รสชาติสะอาดสดชื่น",
      "basePriceSatang": 5500,
      "isAvailable": true
    }
  ],
  "options": {
    "temperature": [{ "code": "hot", "labelTh": "ร้อน", "priceDeltaSatang": -500, "isDefault": false }],
    "size": [{ "code": "S", "labelTh": "เล็ก 12oz", "priceDeltaSatang": 0, "isDefault": false }],
    "sweetness": [{ "code": "50", "labelTh": "หวานพอดี 50%", "priceDeltaSatang": 0, "isDefault": true }],
    "topping": [{ "code": "boba", "labelTh": "ไข่มุกบราวน์ชูการ์", "priceDeltaSatang": 1000, "isDefault": false }]
  }
}
```

### 3. `POST /api/orders`
- รองรับ `idempotencyKey` จาก body `idempotencyKey` หรือ header `Idempotency-Key` (ถ้าส่งมาทั้งคู่และไม่ตรงกันให้คืน `400`)
- Request JSON:
```json
{
  "idempotencyKey": "550e8400-e29b-41d4-a716-446655440000",
  "customerName": "คุณเอ",
  "note": "แยกน้ำแข็ง",
  "items": [
    {
      "menuItemId": 1,
      "quantity": 2,
      "temperature": "iced",
      "size": "M",
      "sweetness": "50",
      "toppings": ["boba"]
    }
  ]
}
```
- **Server-side Validation & Pricing**:
  - `idempotencyKey`: string ยาว `8..128` ตัวอักษร ตรงกับ `/^[A-Za-z0-9_-]+$/`
  - `customerName`: trimmed string ยาว `1..60` ตัวอักษร
  - `note`: optional string, default `''`, trimmed ยาว `0..200` ตัวอักษร
  - `items`: array ยาว `1..30`
  - แต่ละ item: `menuItemId` (จำนวนเต็มบวก มีใน DB และ `is_available = 1`), `quantity` (จำนวนเต็ม `1..20`), `temperature`/`size`/`sweetness` (optional → ถ้าไม่ส่งให้ใช้ option default ของกลุ่มนั้น; ถ้าส่งต้องมีจริงในกลุ่มนั้น), `toppings` (optional array ของ string ที่ valid และไม่ซ้ำกัน, max 10)
  - **ห้ามเชื่อราคาจาก client**: แม้ client ส่ง `price`, `unitPrice`, `unitPriceSatang`, `total`, `totalSatang` มาเป็น `0` หรือค่าใดๆ server ต้องเพิกเฉยและคำนวณใหม่จาก SQLite เท่านั้น:
    `unitPriceSatang = base_price_satang + tempDelta + sizeDelta + sweetnessDelta + sum(toppingDeltas)`
    `lineTotalSatang = unitPriceSatang * quantity`
    `totalSatang = sum(lineTotalSatang)`
- **Idempotency & Concurrency**:
  - คำนวณ `requestHash` (SHA-256 จาก canonical payload ที่ normalize แล้ว)
  - ทำงานใน `BEGIN IMMEDIATE` transaction:
    - ถ้า `idempotency_key` มีอยู่แล้ว และ `request_hash` ตรงกัน → คืน `200` `{ "deduplicated": true, "order": ... }` (ไม่สร้างแถวใหม่)
    - ถ้า `idempotency_key` มีอยู่แล้ว และ `request_hash` ต่างกัน → คืน `409` `{ "error": "..." }`
    - ถ้ายังไม่มี → สร้าง `orders` + `order_items`, กำหนด `order_code` เช่น `ORD-0001` (จาก id ที่เพิ่ง insert) และสุ่ม `tracking_token` 24 bytes hex/base64url → คืน `201` `{ "deduplicated": false, "order": ... }`
- Response order object:
```json
{
  "deduplicated": false,
  "order": {
    "id": 1,
    "orderCode": "ORD-0001",
    "trackingToken": "random-token",
    "customerName": "คุณเอ",
    "note": "แยกน้ำแข็ง",
    "status": "pending",
    "totalSatang": 14000,
    "createdAt": "2026-11-30T13:10:00.000Z",
    "updatedAt": "2026-11-30T13:10:00.000Z",
    "items": [
      {
        "id": 1,
        "menuItemId": 1,
        "itemNameTh": "อเมริกาโน่",
        "quantity": 2,
        "unitPriceSatang": 7000,
        "lineTotalSatang": 14000,
        "options": {
          "temperature": { "code": "iced", "labelTh": "เย็น", "priceDeltaSatang": 0 },
          "size": { "code": "M", "labelTh": "กลาง 16oz", "priceDeltaSatang": 500 },
          "sweetness": { "code": "50", "labelTh": "หวานพอดี 50%", "priceDeltaSatang": 0 },
          "toppings": [{ "code": "boba", "labelTh": "ไข่มุกบราวน์ชูการ์", "priceDeltaSatang": 1000 }]
        }
      }
    ]
  }
}
```

### 4. `GET /api/orders/:orderCode?token=...`
- ตรวจสอบ `orderCode` และ `token` query param ด้วย `crypto.timingSafeEqual`
- ไม่มี/ผิด `token` → `403` (`{ "error": "Forbidden" }`); ไม่พบออเดอร์ → `404`
- สำเร็จ → `200` `{ "order": { "id", "orderCode", "customerName", "note", "status", "totalSatang", "createdAt", "updatedAt", "items" } }` (ไม่คืน `trackingToken` หรือ `idempotencyKey`)

### 5. Auth Endpoints (Kitchen)
- `POST /api/auth/login`: รับ `{ "username": "...", "password": "..." }` → ตรวจสอบด้วย `scryptSync` + `timingSafeEqual`; ผิดคืน `401`; ถูกสร้าง session token 32 bytes สุ่ม เก็บ `sha256(token)` ลง `sessions` (อายุ 12 ชม.) ตั้ง cookie `kitchen_session=<token>; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200` และคืน `200 { "user": { "username", "displayName" } }`
- `POST /api/auth/logout`: ลบ session ใน SQLite (ถ้ามี) และ clear cookie (`Max-Age=0`) → `200 { "ok": true }`
- `GET /api/auth/me`: ถ้ามี valid session → `200 { "authenticated": true, "user": { "username", "displayName" } }`; ถ้าไม่มี → `401 { "authenticated": false, "error": "Unauthorized" }`

### 6. Kitchen Order Endpoints (ต้องผ่าน Auth ทุก route)
- `GET /api/kitchen/orders`:
  - ไม่มี/invalid session → `401`
  - รองรับ `?status=pending|preparing|ready|completed|cancelled` (ถ้าส่งค่าอื่นคืน `400`)
  - คืน `200 { "orders": [...] }` เรียงจากใหม่ไปเก่า (`id DESC`)
- `PATCH /api/kitchen/orders/:id/status`:
  - ไม่มี/invalid session → `401`
  - รับ `{ "status": "..." }`; ตรวจสอบ `:id` เป็นจำนวนเต็มบวก; ไม่พบคืน `404`
  - State transitions ที่อนุญาต:
    - `pending` → `preparing`, `cancelled`
    - `preparing` → `ready`, `cancelled`
    - `ready` → `completed`
  - นอกเหนือจากนี้คืน `409 Conflict`
  - สำเร็จคืน `200 { "order": ... }`

---

## Acceptance Criteria & Verification
1. Server สตาร์ทได้ด้วย `node src/server.js` และสร้าง SQLite database พร้อม seed เมนูและผู้ใช้ครัวปลอมอัตโนมัติ
2. Client ส่งราคาปลอมใน `POST /api/orders` ไม่ได้ผล — server คำนวณราคาจาก DB เท่านั้น
3. ส่ง `POST /api/orders` ซ้ำด้วย `idempotencyKey` เดิม (ทั้ง sequential และ concurrent) ไม่เกิดออเดอร์ซ้ำ; ใช้ key เดิมกับ payload ต่างคืน `409`
4. `/api/kitchen/*` ปฏิเสธคำขอที่ยังไม่ login ด้วย `401`, หน้า `/kitchen` แสดงหน้า login ก่อนเสมอ และไม่ฝังรหัสผ่านไว้ใน frontend
5. `GET /api/orders/:orderCode` ต้องมี `token` ที่ตรงกันจึงดูข้อมูลได้
6. Static server เสิร์ฟเฉพาะไฟล์ frontend ที่อยู่ใน allowlist (ไม่สามารถอ่าน `src/`, `.env`, `data/`, `GEMINI.md`, `.team/`)
7. `node --check`, `node --test`, `npm audit`, และ Playwright E2E flow หลักผ่านครบถ้วน
