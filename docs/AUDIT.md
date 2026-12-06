# Baseline Audit & Target Architecture

**Starting Repository State**
- Branch: `main` (`origin/main` at `fd7f6ec`)
- Working tree: Clean (no uncommitted changes)

---

## 1. Current Architecture & File Map

### Backend (`backend/`)
- `index.js`: Express + HTTP server + Socket.IO setup, hardcoded 84-symbol `stockPrices` dictionary, 1-second `setInterval` random-walk price ticks, CORS, JSON middleware, `/api/auth`, `/api/dashboard`, `/api/admin`, `/api/ai`, `/api/health`.
- `middleware/auth.js`: `verifyToken` (JWT verification, `User.findById`, `isActive` check) and `verifyAdmin` (`role === "admin"`).
- `models/User.js`: `name`, `email`, `password`, `phone`, `role` (`user`/`admin`), `isActive`, `kycStatus`, `funds` (Number), `avatar`, `lastLogin`.
- `models/Order.js`: `user`, `name`, `qty`, `price`, `mode` (`BUY`/`SELL`), `status` (`OPEN`/`EXECUTED`/`CANCELLED`/`REJECTED`), `orderType` (`MARKET`/`LIMIT`/`SL`/`SL-M`), `product` (`CNC`/`MIS`/`NRML`), `exchange` (`NSE`/`BSE`).
- `models/Holding.js`: `user`, `name`, `qty`, `avg`, `price`, `net`, `day`, `isLoss`.
- `models/Position.js`: `user`, `product`, `name`, `qty`, `avg`, `price`, `net`, `day`, `isLoss`.
- `models/Watchlist.js`: `user`, `name`, `price`, `change`, `changePercent`, `isDown`, `exchange`.
- `routes/auth.js`: `/signup`, `/login`, `/me`, `/profile`, `/change-password`.
- `routes/dashboard.js`: `/holdings`, `/positions`, `/orders` (GET/POST/DELETE), `/funds` (GET/POST `/add`), `/watchlist` (GET/POST/DELETE), `/summary`.
- `routes/admin.js`: `/stats`, `/users` (GET list, GET `:id`, PUT `:id`, DELETE `:id`), `/orders`, `/create-admin`.
- `routes/ai.js`: `POST /chat` calling Gemini 2.5 Flash with portfolio context.
- `reset-admin.js`: Standalone script resetting first admin password to hardcoded `Admin@123`.
- `package.json`: References missing `seed.js` in `"seed": "node seed.js"`.

### Frontend (`frontend/src/`)
- `main.jsx`: React Router routes (`/`, `/about`, `/products`, `/pricing`, `/support`, `/signup`, `/login`, `/dashboard/*`, `/admin/*`, `*`), `ProtectedRoute`, `AdminRoute`, `PublicRoute`.
- `context/AuthContext.jsx`: Stores `user` and `token` in `localStorage`, verifies `/auth/me` on mount.
- `context/GeneralContext.jsx`: Manages Buy/Sell modal open state, `selectedStock`, and `refreshCount`.
- `hooks/useLivePrices.js`: Singleton `socket.io-client` connecting to `VITE_BACKEND_URL || "http://localhost:3002"`.
- `utils/api.js`: Axios instance with `/api` baseURL, JWT request interceptor, global 401 redirect to `/login`.
- `utils/stocks.js`: Hardcoded 36-stock `NSE_STOCKS` array, `searchStocks`, `getStock`.
- `components/StockSearch.jsx`: Autocomplete input using `utils/stocks.js`.
- `dashboard/`: `Dashboard.jsx`, `Summary.jsx`, `WatchList.jsx`, `Markets.jsx`, `Orders.jsx`, `Holdings.jsx`, `Positions.jsx`, `Funds.jsx`, `Profile.jsx`, `BuyActionWindow.jsx`, `SellActionWindow.jsx`, `AIChatbot.jsx`, unused `TradeSummaryCard.jsx` and `TradeInsightCard.jsx`.
- `admin/`: `AdminLayout.jsx`, `AdminDashboard.jsx`, `AdminUsers.jsx`, `AdminUserDetail.jsx`, `AdminOrders.jsx`.
- `landing_page/`: `Navbar.jsx`, `Footer.jsx`, `pages.jsx`, `home/HomePage.jsx`, `signup/Login.jsx`, `signup/Signup.jsx`.
- `index.html`: Missing `/favicon.svg`, Zerodha official title.
- `vercel.json`: Hardcoded Render backend rewrite + SPA fallback.
- `.gitignore`: Only ignores `.env.local` and `.env.production` (not `.env`).

---

## 2. Confirmed Audit Findings

### Critical — Financial & Data Integrity
1. **Non-transactional sequential mutations in `POST /api/dashboard/orders`**: `User.funds`, `Holding`/`Position`, and `Order` are mutated sequentially without a MongoDB transaction or conditional atomic guard. Mid-flight errors leave partial mutations; concurrent `BUY` requests can overspend funds.
2. **Missing numeric/input validation**: `qty` and `price` are only truthiness-checked. Negative/zero/NaN/Infinity/decimal quantities pass backend checks (`BUY` with negative price/qty increases funds). Frontend uses `parseInt` for quantity while input allows decimals.
3. **Client-trusted price & unsupported order types**: `MARKET`, `LIMIT`, `SL`, `SL-M` all execute immediately at the client-supplied `price` instead of server-owned simulated prices or pending limit execution.
4. **Inconsistent product semantics**: `NRML` is silently treated as `CNC` holdings; `SELL` falls back across `Position` and `Holding` instead of enforcing `MIS` <-> `Position` and `CNC` <-> `Holding`.
5. **Broken cancellation**: `DELETE /api/dashboard/orders/:id` marks `EXECUTED` orders as `CANCELLED` without checking status or reversing accounting effects.
6. **No financial audit ledger**: No `LedgerEntry` model exists to reconcile deposits, trades, reservations, releases, and admin adjustments.
7. **Floating-point arithmetic**: Raw JS floats are used for INR currency (`totalCost`, `avg`, `funds`).

### Critical — Security & Authorization
8. **Unauthenticated admin creation (`POST /api/admin/create-admin`)**: Compares `setupKey !== process.env.ADMIN_SETUP_KEY`; when both are `undefined`, `undefined !== undefined` is `false` and anyone can create an admin. `.env.example` also ships a predictable key (`admin_setup_key_2024`).
9. **Hardcoded admin password reset (`backend/reset-admin.js`)**: Resets admin password to `Admin@123` and crashes if no admin exists.
10. **Session/token lifecycle gaps**: Password changes do not invalidate existing JWTs (`tokenVersion` absent). Deactivated users' sockets are not restricted.
11. **Missing startup & security middleware**: No startup env validation (`JWT_SECRET`, `MONGO_URI`), no Helmet, no body size limit, no rate limiting, no ObjectId validation (returns 500 on malformed IDs), unescaped regex in admin search (`$regex: search`), missing `runValidators: true` in admin `PUT /users/:id`.
12. **Non-atomic user deletion**: `DELETE /api/admin/users/:id` leaves orphaned `Watchlist` documents, has no transaction, and allows deleting self or last admin.

### High — Market Data & Catalogue Consistency
13. **Mismatched catalogues**: `backend/index.js` defines 84 symbols (`LTIM`, `M_M`, `BAJAJ_AUTO`) while `frontend/src/utils/stocks.js` defines 36 (`LT`, `M&M`, `BAJAJFINSV`, `BRITANNIA`). Orders for frontend-only symbols exist without backend live prices; 50+ backend symbols cannot be searched in UI.
14. **Misleading "52W Range" & static sort in `Markets.jsx`**: `PriceRangeBar` fabricates a range from `price % 97` and labels it `52W Range`. Sorting by price sorts on static seed price instead of live price. Watchlist POST persists fabricated static `+0.50%` change.
15. **Production localhost socket fallback**: `useLivePrices.js` falls back to `http://localhost:3002` when `VITE_BACKEND_URL` is unset, and does not track connection status or tick sequence numbers.

### High — Frontend Logic, UX & Auth
16. **Stale selection in `StockSearch.jsx`**: Typing a new non-empty query clears local `selected` without calling `onChange(null)`, allowing submission of the previous stock. Lacks keyboard navigation and ARIA listbox roles.
17. **`SellActionWindow.jsx` holdings-only assumption**: Loads only `/dashboard/holdings`, failing to show/sell `MIS` positions. Allows editing `MARKET` price and triggers double refresh (`triggerRefresh()` + `onClose(true)`).
18. **`Summary.jsx` donut math error**: Plots `[funds, invested, abs(pnl)]` while center shows `funds + invested`, double-counting profit and counting losses positively; omits `positions` from portfolio breakdown.
19. **Misleading labels in `Holdings.jsx` & `Positions.jsx`**: Labels `(price - avg) / avg` as `Day` / `Day Chg%`. `Positions.jsx` presents a 2-point snapshot line chart as a "Live Chart" time series.
20. **Auth UX defects**: `/signup` and `/login` omit `phone` and `kycStatus` in response; Axios 401 interceptor forces `window.location.href = "/login"` even on wrong-password login 401s; `AuthContext` trusts `localStorage` `user` before verifying token; `Profile.jsx` hardcodes `"Active"` badge.
21. **Admin UI defects**: `AdminUsers.jsx` fires duplicate requests on search change and hardcodes pagination buttons to `Math.min(pages, 5)`; `AdminUserDetail.jsx` omits positions and crashes if fetch fails; missing error/retry states across dashboard & admin pages.

### Medium — AI, Branding, Dead Code & Ops
22. **Unused phantom AI components**: `TradeSummaryCard.jsx` and `TradeInsightCard.jsx` call nonexistent `/ai/trade-summary` and `/ai/trade-insight`.
23. **AI privacy & safety**: `POST /api/ai/chat` sends full portfolio/name to Gemini without explicit user consent disclosure, weakens safety with `BLOCK_NONE`, lacks history validation/size caps/timeouts/rate limits; `AIChatbot.jsx` can append stale responses after `clearChat()`.
24. **Misleading Zerodha branding & dead assets/scripts**: Official Zerodha name, corporate CIN (`U67120KA2010PTC040918`), customer counts (`1.5 Cr+`), real brokerage/KYC claims, missing `/favicon.svg`, missing `backend/seed.js`, `href="#"` links in `Footer.jsx`, inaccurate `README.md`, and `frontend/.gitignore` missing `.env`.

---

## 3. Target Architecture

1. **Money & Precision**: Store and compute all INR balances, order values, and ledger entries in integer **paise** (`1 INR = 100 paise`) via `backend/utils/money.js`, exposing clean decimal INR fields in API responses alongside exact integer paise where helpful.
2. **Canonical Instruments & Simulated Market Engine**:
   - `backend/data/instruments.js`: Single canonical list of simulated NSE/BSE equities with unique `symbol`, `name`, `exchange`, `basePricePaise`, `sector`.
   - `backend/models/Instrument.js`: MongoDB-backed catalogue synced at startup with unique index on `symbol`.
   - `backend/services/marketEngine.js`: Server-owned simulated price engine with deterministic/seeded mode for tests, `seq` monotonic counter, `openPrice`, `prevClose`, `price`, `change`, `changePercent`, `isDown`, `isSimulated: true`, clean `start()`/`stop()` lifecycle, and Socket.IO broadcast + `/api/market/*` HTTP endpoints.
3. **Order Execution & Ledger Service (`backend/services/orderService.js`)**:
   - Supports equity `CNC` (delivery -> `Holding`) and `MIS` (intraday -> `Position`). `NRML` removed.
   - Supports `MARKET` (immediate fill at authoritative server simulated price) and `LIMIT` (pending `OPEN` order with fund/share reservation, deterministic trigger matching in `marketEngine`/order matcher, and safe single-use `CANCELLED` transition releasing reservations). `SL` and `SL-M` removed.
   - Whole-share integer quantities (`qty >= 1`, integer) enforced identically on frontend and backend.
   - Atomic MongoDB replica-set transactions (`mongoose.startSession()` + `withTransaction`), idempotency key deduplication (`Order.idempotencyKey` unique sparse index), and `LedgerEntry` double-entry-style audit trail (`balanceBeforePaise`, `balanceAfterPaise`, `qtyBefore`, `qtyAfter`, `realizedPnlPaise`).
4. **Hardened Security & Admin**:
   - Startup env validation (`backend/config/env.js`), Helmet, strict CORS allowlist shared by Express & Socket.IO, body size cap (`100kb`), route-specific rate limiters, ObjectId & DTO validation, escaped search queries, `tokenVersion` session invalidation on password change/deactivation, one-time fail-closed admin bootstrap (`/api/admin/bootstrap`), operator-controlled seed/bootstrap scripts without hardcoded passwords.
5. **Honest Paper-Trading Frontend**:
   - Rebranded to **PaperKite** (Educational Paper-Trading Simulator) with original `favicon.svg` and accurate disclosures.
   - Centralized config (`frontend/src/utils/config.js`), shared `MarketContext` / `useLivePrices` with connection state & sequence ordering, `ErrorBoundary`, consistent loading/error/retry states, fixed portfolio/summary math, accessible `StockSearch`, and explicit AI data-sharing consent + cancellation.
