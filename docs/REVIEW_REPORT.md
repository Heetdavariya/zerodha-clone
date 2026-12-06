# Project Audit & Review Report

**Date:** 2026-12-06  
**Branch:** `main`  
**Scope:** Line-by-line audit of `backend/`, `frontend/src/`, database models, migration/seed/bootstrap scripts, configuration, lockfiles, and automated test suites.

---

## 1. Confirmed Bugs Found & Fixed

| # | Severity | Issue & Affected Files | Root Cause | Fix Implemented |
|---|---|---|---|---|
| 1 | **Critical** | `SELL LIMIT` execution could mutate portfolio even if account was deactivated (`backend/services/orderService.js`) | `matchOpenLimitOrdersForSymbol()` called `applySellPortfolio()` before verifying `User.isActive`, and returned `null` on missing/inactive user instead of throwing to abort the transaction. | Verified active user inside the transaction before any portfolio mutation; changed post-mutation missing/inactive user handling to throw so MongoDB aborts and rolls back completely. Added `cancelOpenOrdersForUser()` on account deactivation. |
| 2 | **Critical** | Legacy DB migration masked absent fields with Mongoose defaults (`backend/scripts/migrate.js`) | Mongoose hydrated missing `fundsPaise`, `reservedFundsPaise`, `costBasisPaise`, and `reservedQty` with schema default `0`, causing `typeof doc.field !== "number"` checks to skip legacy balances/cost basis. Also lacked duplicate alias merging, opening-balance ledger backfill, and `OPEN` `SL`/`SL-M` handling. | Rewrote `migrate.js` to read/update raw MongoDB BSON documents (`Model.collection`), added `--dry-run`, opening-balance `LedgerEntry` backfill for `reconcileUserAccount()`, `M_M`/`BAJAJ_AUTO` duplicate merging, and safe cancellation/reservation release for unsupported `OPEN` `SL`/`SL-M` orders. |
| 3 | **High** | Non-atomic `/api/admin/bootstrap` & last-admin write skew (`backend/routes/admin.js`, `backend/models/SystemLock.js`, `backend/scripts/bootstrap-admin.js`) | Separate `countDocuments({ role: "admin" })` + `create()` allowed concurrent bootstrap requests to create multiple admins; snapshot isolation allowed concurrent deactivation/deletion of two admins to leave 0 active admins. | Added `SystemLock` singleton lock (`initial_admin_bootstrap`) inside `runInTransaction` for database-enforced one-time bootstrap, and `admin_roster_lock` serialization for concurrent admin deactivation/deletion. |
| 4 | **High** | Parallel operations on one MongoDB transaction session (`backend/routes/admin.js`) | `DELETE /api/admin/users/:id` used `Promise.all()` with 6 queries sharing one `session`, which is unsafe in MongoDB/Mongoose sessions. | Replaced with sequential `await` operations inside `runInTransaction()`. |
| 5 | **High** | Case-sensitive ObjectId self-protection & rejection of uppercase valid ObjectIds (`backend/utils/validation.js`, `backend/routes/admin.js`) | `isValidObjectId` compared `ObjectId.toString()` (lowercase) to raw string, and `admin.js` compared `String(req.user._id) === req.params.id` directly. | Validated 24-hex ObjectIds case-insensitively and normalized via `normalizeObjectId()` before all self-protection checks and socket disconnection. |
| 6 | **High** | Dropped market ticks in limit-order matcher (`backend/index.js`, `backend/services/orderMatcher.js`, `backend/models/Order.js`, `backend/services/orderService.js`) | `index.js` used a boolean `isMatchingOrders` guard that discarded any price tick arriving while a previous match run was in progress, and lacked pre-order tick causality checks. | Created bounded `SerializedOrderMatcher` queue (coalescing overflow ticks with min/max price envelopes so threshold crossings are never lost), tracked `createdAtSeq` on orders, and guarded against executing on ticks at/before order creation. |
| 7 | **High** | Wrong current password logged user out (`backend/routes/auth.js`) | `PUT /api/auth/change-password` returned HTTP `401` on wrong `currentPassword`, triggering the global Axios 401 session-clear interceptor. | Changed incorrect `currentPassword` response to HTTP `400` with field-level error, preserving `401` strictly for invalid/revoked JWTs. |
| 8 | **High** | Live price socket stayed disconnected or used stale token after password change (`frontend/src/hooks/useLivePrices.js`, `frontend/src/context/AuthContext.jsx`) | `AuthContext.login()` updated `localStorage` but did not re-authenticate the singleton Socket.IO connection; `reconnect_attempt` reused initial stale token. | Exported `syncLiveSocketToken(token)` from `useLivePrices.js`, wired it into `AuthContext.login()` and `refreshUser()`, and refreshed `socket.auth` on `reconnect_attempt`. |
| 9 | **High** | Idempotency keys regenerated on client retries & missing payload fingerprint (`frontend/src/dashboard/BuyActionWindow.jsx`, `SellActionWindow.jsx`, `Funds.jsx`, `backend/services/orderService.js`, `Order.js`, `LedgerEntry.js`) | Frontend generated a fresh UUID on every click, defeating retry idempotency; aborting POST on modal close masked committed server transactions; backend did not detect key reuse with a different payload. | Frontend now retains one key per logical payload fingerprint across uncertain retries, refreshes state on uncertain errors, and avoids aborting in-flight POST transactions. Backend binds SHA-256 `idempotencyFingerprint`, handles `E11000` concurrent key races, and returns `409 Conflict` on mismatched payload reuse. |
| 10 | **Medium** | Transient `/auth/me` failures wiped valid sessions & `Profile` refresh loop risk (`frontend/src/context/AuthContext.jsx`, `frontend/src/main.jsx`) | `refreshUser()` cleared `localStorage` on every catch (including 503/network outages), and setting `loading = true` during background refresh risked unmounting `Dashboard`/`Profile`. | Distinguished `401`/`403` (clear session) from transient network/5xx errors (preserve token, block protected UI with `SessionRecovery` + `Retry verification`), and kept background `refreshUser()` non-unmounting. |
| 11 | **Medium** | Unguarded non-array API payload crash & Admin abort-spinner race (`frontend/src/dashboard/WatchList.jsx`, `Orders.jsx`, `Holdings.jsx`, `Positions.jsx`, `frontend/src/admin/AdminUsers.jsx`, `AdminOrders.jsx`) | `data || []` evaluates to `{}` if an API response is a non-array object, crashing `.map()`; aborted requests in `AdminUsers`/`AdminOrders` ran `finally { setLoading(false) }` while a newer request was still running. | Added `Array.isArray(data)` guards in all dashboard list views and `abortRef.current === controller` guards in `AdminUsers`/`AdminOrders`. |
| 12 | **Low** | Missing `reservedQty <= qty` schema invariant & unbounded order fetch (`backend/models/Holding.js`, `Position.js`, `backend/routes/dashboard.js`) | Schemas lacked a validator ensuring `reservedQty <= qty`; `GET /api/dashboard/orders` had no `.limit()`. | Added `reservedWithinQty` Mongoose validator and `.limit(500)` on `GET /api/dashboard/orders`. |

---

## 2. Regression Tests Added

- **Backend (`backend/tests/`):**
  - `trading.test.js`: Added tests for `SELL LIMIT` rejection/rollback on pre-match and concurrent mid-match deactivation; `SerializedOrderMatcher` delayed-tick crossing & `createdAtSeq` causality; deposit idempotency fingerprinting, concurrent duplicate keys, and `409` payload mismatch conflicts. (8 tests total in file)
  - `migration_and_admin_regressions.test.js`: Added tests for concurrent `/api/admin/bootstrap` atomicity; concurrent last-admin deactivation/deletion protection; lowercase/uppercase/mixed-case ObjectId self-protection; atomic cancellation & reservation release on trader deactivation; and legacy raw BSON migration (`--dry-run`, opening-balance ledger, symbol alias merge, `SL`/`SL-M` conversion/cancellation, idempotency). (4 tests)
  - `auth.test.js`: Added regression assertion that wrong current password on `/api/auth/change-password` returns `400`. (5 tests total in file)
- **Frontend (`frontend/src/tests/`):**
  - `AuthAndApi.test.jsx`: Added tests for wrong current password (`400`) preserving session while real `401` logs out; `AuthProvider` preserving token on transient `503` with `Session check unavailable` + `Retry verification` recovery. (5 tests total in file)
  - `LiveSocketLifecycle.test.jsx`: Added test for `syncLiveSocketToken()` reconnecting with replacement JWT after password change without duplicate sockets. (1 test)
  - `TradingAndSummary.test.jsx`: Added tests for `BuyActionWindow` and `Funds` reusing the exact `X-Idempotency-Key` on transient error retries and rotating on payload changes. (6 tests total in file)

---

## 3. Validation Commands & Results

- **Backend syntax checks (`node -c` across 14 modified/new backend files):** PASS.
- **Backend Vitest suite (`cd backend && npm test`):** **PASS** — 5 test files, 22/22 tests passed against isolated local MongoDB 7.0 replica set (`127.0.0.1:27018`, `rs0`).
- **Frontend Vitest suite (`cd frontend && npm test`):** **PASS** — 4 test files, 13/13 tests passed.
- **Frontend production build (`cd frontend && npm run build`):** **PASS** — built `dist/` cleanly with Vite 5.4.21.
- **Dependency audit (`npm audit`):** Reported transitive vulnerabilities in existing locked packages (`mongoose <=8.24.9`, `engine.io <=6.6.12`, `body-parser`, `esbuild/vite <=6.4.3`, `axios`, `ws`, `tinypool`). Major breaking upgrades were intentionally not forced automatically.

---

## 4. Remaining Limitations & Environment Notes
- Interactive real-browser E2E testing (`chrome_devtools` MCP / Playwright) remains unavailable in this environment (`chrome_devtools` MCP and `ms-playwright` not present); visual browser verification of the UI should be performed in Chrome.
- `npm audit` vulnerabilities requiring major upgrades (e.g. Mongoose 9 / Vite 6+ / Vitest 4 in frontend) are documented for scheduled dependency maintenance rather than forced mid-audit.
