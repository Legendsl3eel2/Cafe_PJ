# QA test report

Date: 2026-12-02

## Summary

Existing automated API suite passes (4/4). Node syntax checks pass for backend and both frontend scripts. Browser E2E was not run because Playwright and Puppeteer are not installed. `npm audit` could not run because the repository has no lockfile (`ENOLOCK`). No product files were modified.

## Acceptance criteria

| Item | Result | Evidence |
|---|---|---|
| Server starts, creates SQLite schema, and seeds demo menu and kitchen user | PASS | `tests/api.test.js` launches `startServer()` with a temporary DB; health/menu/auth flows pass. `src/db.js` creates the schema, sets the three required PRAGMAs, seeds menu/options idempotently, and hashes credentials with scrypt and a random salt. Direct `node src/server.js` using its default on-disk database was not exercised to avoid creating product data. |
| Client price tampering has no effect | PASS | Existing test `server calculates prices strictly from SQLite and ignores client price tampering` passes; server normalizes from DB menu/options in `src/orders.js` and ignores extraneous price fields. |
| Sequential/concurrent idempotency and mismatched payload handling | PASS | Existing test `idempotency prevents duplicate sequential and concurrent orders, and rejects mismatched payload with 409` passes. Implementation uses a unique DB key and `BEGIN IMMEDIATE`. |
| Kitchen authorization, login-first view, no frontend password | PASS | Existing kitchen auth/state-flow test passes; static HTML has login section visible and dashboard hidden; `kitchen.js` calls `/api/auth/me` before showing dashboard; frontend contains no hardcoded credential. |
| Tracking requires matching token | PASS | Existing kitchen/tracking test passes; `src/orders.js` checks equal-length token bytes with `crypto.timingSafeEqual`, and tracked response omits both tracking token and idempotency key. |
| Static allowlist only; private files inaccessible | PASS | Existing static allowlist test passes, including traversal/private paths. `src/server.js` maps only the five frontend resources plus the two page aliases. |
| `node --check`, `node --test`, `npm audit`, Playwright E2E | NOT VERIFIED | `node --test` passes 4/4. `node --check` completed successfully for `src/server.js`, `src/orders.js`, `src/auth.js`, `src/db.js`, `app.js`, and `kitchen.js`. `npm audit --omit=dev` fails before audit with `ENOLOCK` because there is no package lock. Playwright/Puppeteer packages are absent, so browser E2E was not run. |

## Requirement and edge-case matrix

| Area / item | Result | Evidence |
|---|---|---|
| API response JSON content type, `no-store`, required security headers | PASS | `src/server.js` sets these headers in common API `send()`; health/menu tests check headers. |
| Request body limit (64 KiB) / oversized body returns 413 | PASS | `src/server.js` counts streamed bytes and throws `HttpError(413)` above `maxBodyBytes` (65,536). Code review; no explicit automated oversize-body test in existing suite. |
| Health endpoint payload | PASS | Existing health test asserts HTTP 200 and `{ ok: true }`. |
| Menu seed and API shape | PASS | Existing test asserts 8 items and expected option group minimums. `src/db.js` has the specified seed data and `GET /api/menu` maps fields to contract names. Exact Thai text fidelity has a finding below. |
| DB schema, foreign keys, WAL, busy timeout, constraints | PASS | `src/db.js` review confirms all requested tables, uniqueness/foreign-key constraints, and PRAGMAs. Not all schema constraints were probed with direct failing inserts. |
| Order validation: key syntax/length, customer/name/note bounds, item count, ID/quantity, availability, option group/code, topping validity/duplicates/max | PASS | `src/orders.js` contains checks for all specified bounds and lookups. Existing tests exercise valid orders/pricing and duplicate behavior; boundary variants are code-reviewed, not all separately executed. |
| Defaults for omitted temperature/size/sweetness; optional note/toppings | PASS | `normalizeOrder()` uses DB defaults and empty note/toppings. Pricing test exercises seeded options. |
| Server-side integer satang arithmetic and overflow | PASS | `src/orders.js` computes from DB deltas and rejects non-safe totals; price tampering test passes. |
| Key body/header mismatch | PASS | `src/server.js` returns 400 when both supplied idempotency keys differ. Code review; no explicit assertion in current tests. |
| Canonical request hash / same key, semantically same request | PASS | Hash is SHA-256 over normalized payload, so omitted defaults normalize to chosen defaults. Existing test covers repeated identical payload and different payload conflict. |
| Tracking missing/wrong token and unknown order | PASS | Existing tracking test covers authorization; code returns 404 for unknown code and 403 for missing/wrong token. |
| Login bad credentials, scrypt, timing-safe compare, token hashing, cookie attributes, 12h session | PASS | Existing kitchen auth test passes. `src/auth.js` uses scrypt and timing-safe equality, 32-byte random session token and stores SHA-256 digest; `src/server.js` sets HttpOnly, SameSite=Lax, Path, Max-Age. Secure cookie is not set; deployment is explicitly out of scope and local host is HTTP. |
| Logout invalidation / expired session | PASS | Code review: logout deletes digest; `getSessionUser()` checks expiry. Existing kitchen flow tests logout/session invalidation. Expiry boundary not separately simulated. |
| Kitchen list auth/filter/order sorting; status updates and legal transitions | PASS | Existing test covers unauthenticated access, filtering/status updates and transition enforcement. Implementation validates allowed statuses and IDs. |
| XSS through customer name/note/menu/order content | PASS | Frontend rendering uses `textContent` and DOM element creation; review found no `innerHTML` or `eval`. This was not validated in a real browser. |
| Static path traversal / source, data, env, package, team file exposure | PASS | Existing static test exercises allowlist/security; server uses exact URL pathname allowlist and reads mapped filenames only. |
| Duplicate submit from customer UI | PASS | `app.js` guards with `state.isSubmitting`, disables submit during request and reuses same idempotency key after network errors; server provides transaction idempotency. Code review; browser race was not exercised. |
| Frontend customer flow: menu, customization, cart, submit, tracking | NOT VERIFIED | Source review confirms these paths and DOM handlers exist; no browser engine or Playwright installed, so full interactive rendering, keyboard behavior, and polling were not exercised. |
| Frontend kitchen flow: login, list/filter, update, logout | NOT VERIFIED | Source review confirms login check, filtering, polling, status actions, logout; no interactive browser run. |
| No committed live credentials or exposed secrets | PASS | Manual source review of frontend and config found only the explicitly documented fake demo defaults in `.env.example` / config; no live keys or credentials identified. These demo defaults are intentionally usable for this prototype and would be unsafe if exposed in a public deployment. |
| Runtime dependencies / supply chain constraint | PASS | `package.json` declares no runtime dependencies. No dependency installation was performed. |

## Findings

1. **FAIL — Thai text is corrupted in backend seed and kitchen page.** `src/db.js` stores mojibake strings for seeded Thai menu names/categories/descriptions/option labels, and `kitchen.html` contains mojibake in visible page text. This conflicts with the Thai-language menu and kitchen interface specified in the brief. Customer `index.html` and frontend JS display Thai correctly, so the corruption is localized to the identified files. Evidence: UTF-8 inspection of those source files; the API returns stored seed strings as-is.
2. **NOT VERIFIED — Full browser E2E.** No browser test dependency is installed; no package was installed per the no-extra-dependency constraint.
3. **NOT VERIFIED — npm audit.** No lockfile exists, and npm audit requires a lockfile; command returned `ENOLOCK`.

## Notes

The only file created for this QA task is this report. Existing `tests/api.test.js` was not modified. No tests were added or product code changed.
