# PaperKite — Educational Paper-Trading Simulator

**Live Demo:** [https://zerodha-clone-flax.vercel.app](https://zerodha-clone-flax.vercel.app)

PaperKite is an educational full-stack equity paper-trading simulator built with React, Vite, Express, MongoDB, and Socket.IO. Inspired by modern Indian brokerage dashboards (such as Zerodha Kite), it demonstrates transactional order execution, integer-paise virtual ledger accounting, simulated WebSocket market quotes, role-based portfolio administration, and an AI/built-in portfolio assistant.

> **Disclaimer:** PaperKite is an independent educational project. It is **not** affiliated with Zerodha Broking Ltd, NSE, BSE, or SEBI. All funds are virtual INR, all market prices are server-simulated, and no real money, real trades, or real financial advice are involved.

---

## Key Features

### Trader Simulator
- **Authentication & Session Security:** Signup, login, logout token revocation, password change invalidating prior sessions (`tokenVersion`), transient `/auth/me` session recovery UI, and active-account enforcement on both HTTP routes and Socket.IO connections.
- **Canonical Simulated Market Feed:** 87 canonical NSE/BSE equity instruments served from `/api/market/instruments` and streamed over Socket.IO with monotonic sequence numbers (`seq`), session high/low ranges, and live connection-status indicators.
- **Atomic Order Execution (`MARKET` & `LIMIT`):**
  - Whole-share integer quantities (`1–1,000,000`).
  - `MARKET` orders fill immediately at the server-owned simulated price (client execution prices are ignored).
  - `LIMIT` orders execute immediately if marketable, or remain `OPEN` with virtual funds (`BUY`) or shares (`SELL`) reserved until matched by simulated market ticks (`SerializedOrderMatcher`) or cancelled.
  - Idempotent order and deposit writes (`X-Idempotency-Key` + SHA-256 `idempotencyFingerprint`, returning `409 Conflict` if a key is reused with different parameters).
  - Only `OPEN` orders can be cancelled; executed/cancelled orders cannot have history rewritten.
- **Strict Product Isolation (`CNC` & `MIS`):**
  - `CNC` (Delivery) trades manage `Holding` records.
  - `MIS` (Intraday) trades manage `Position` records.
  - Selling never falls back across products.
- **Integer-Paise Accounting & Ledger:** All monetary calculations run in integer paise (`1 INR = 100 paise`) inside MongoDB replica-set transactions, writing an auditable `LedgerEntry` for every deposit, trade fill, reservation, cancellation release, and admin fund adjustment.
- **Watchlist:** Stores canonical symbol + exchange and displays live server-simulated quotes.
- **PaperKite AI Assistant:** Uses Google Gemini (`gemini-2.5-flash`) with explicit user consent when `GEMINI_API_KEY` is configured on the server, and automatically falls back to a built-in simulator portfolio assistant (backed by live `/api/dashboard/summary` data) when no Gemini key is configured.

### Admin Console
- **One-Time Fail-Closed Bootstrap:** `POST /api/admin/bootstrap` requires a high-entropy `ADMIN_SETUP_KEY` (24+ chars), uses timing-safe comparison, and permanently locks via `SystemLock` once an initial admin exists.
- **Concurrent Last-Admin & Self-Protection:** Serializes admin deactivation/deletion under `SystemLock` (`admin_roster_lock`) and normalizes ObjectIds case-insensitively before self-protection checks.
- **Platform Stats & Lifecycle:** UTC-aligned 7-day trader registration chart (excluding admins), order status breakdown (`EXECUTED`, `OPEN`, `CANCELLED`, `REJECTED`), paginated search/filters, ledger-backed fund adjustments, automatic cancellation & reservation release for `OPEN` orders when deactivating a user, and atomic deletion across all owned collections.

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | React 18, Vite 5, React Router v6, Chart.js, Axios, Socket.IO Client |
| Backend | Node.js, Express 4, Socket.IO 4, Mongoose 8, Helmet, express-rate-limit, bcryptjs, jsonwebtoken |
| Database | MongoDB 7+ (Replica Set required for multi-document ACID transactions) |
| Testing | Vitest, Supertest, React Testing Library, jsdom |

---

## System Architecture

```mermaid
flowchart LR
  User["Browser (React 18 + Vite SPA)\nhttps://zerodha-clone-flax.vercel.app"]
  API["Express 4 REST API (/api/*)"]
  WS["Socket.IO 4 Server (/socket.io)"]
  ME["MarketEngine\n(87 canonical symbols, 1s random walk)"]
  OM["SerializedOrderMatcher\n(Bounded FIFO queue + price envelope)"]
  OS["OrderService\n(ACID transactions, idempotency, ledger)"]
  DB[("MongoDB Replica Set (rs0)\nUser, Order, Holding, Position,\nLedgerEntry, Watchlist, Instrument, SystemLock")]
  Gemini["Google Gemini API\n(Optional, requires GEMINI_API_KEY)"]

  User -- "HTTPS JSON + JWT + X-Idempotency-Key" --> API
  User <-- "WebSocket + JWT (price_snapshot, price_update, order_executed)" --> WS
  ME -- "Tick (updates, seq)" --> WS
  ME -- "Tick (updates, seq)" --> OM
  OM -- "Match OPEN LIMIT orders" --> OS
  API --> OS
  OS -- "Multi-document transactions" --> DB
  API -- "Read / Admin / Auth queries" --> DB
  API -- "POST /api/ai/chat (when configured + consent)" --> Gemini
```

### Working Flow Overview

1. **Startup & Market Simulation (`backend/index.js`):**
   - `validateEnv()` validates `MONGO_URI`, `JWT_SECRET`, CORS origins (`FRONTEND_URL` / `FRONTEND_URLS`), `PORT`, and optional `ADMIN_SETUP_KEY`.
   - Express middleware (`helmet`, strict `cors`, `100kb` JSON body limit) and Socket.IO attach to one HTTP server.
   - Once Mongoose connects to the MongoDB replica set, `syncInstruments()` upserts all 87 canonical instruments, and `marketEngine.start(1000)` emits simulated price ticks every second (`seq = 1, 2, ...`).
2. **Authentication & Live Socket Sync (`AuthContext.jsx`, `useLivePrices.js`, `middleware/auth.js`, `socket.js`):**
   - `POST /api/auth/signup` and `POST /api/auth/login` issue an HS256 JWT carrying `{ id, tokenVersion }`.
   - Every protected HTTP request and Socket.IO handshake verifies JWT signature, `user.isActive`, and `user.tokenVersion`. Logout (`POST /api/auth/logout`) or password change (`PUT /api/auth/change-password`) increments `tokenVersion`, revoking older tokens and updating/reconnecting the live socket (`syncLiveSocketToken()`).
   - Wrong `currentPassword` returns HTTP `400` (keeping the session intact), while transient `/auth/me` `5xx`/network errors preserve the token behind a retryable `SessionRecovery` screen instead of wiping credentials.
3. **Order Placement, Matching & Accounting (`BuyActionWindow.jsx`, `SellActionWindow.jsx`, `orderService.js`, `orderMatcher.js`):**
   - The client generates one `X-Idempotency-Key` per logical order/deposit payload and reuses it across uncertain network/timeout retries.
   - `orderService.js` hashes the normalized payload (`idempotencyFingerprint`) and executes inside `runInTransaction()`:
     - **Immediate fills (`MARKET` or marketable `LIMIT`):** Updates `User.fundsPaise`, `Holding` (`CNC`) or `Position` (`MIS`) cost basis/average price in integer paise, writes an `EXECUTED` `Order`, and records a `LedgerEntry`.
     - **Resting `LIMIT` orders:** Reserves virtual cash (`User.reservedFundsPaise` for `BUY`) or shares (`Holding.reservedQty` / `Position.reservedQty` for `SELL`), writes a `RESERVE` ledger entry, and saves an `OPEN` order with monotonic `createdAtSeq`.
   - Every 1-second `marketEngine` tick feeds `SerializedOrderMatcher` (bounded FIFO queue coalescing overflow into min/max price envelopes so crossings are never dropped). Only `OPEN` orders created at/before the tick (`createdAtSeq <= tickSeq`) for active accounts match, fill atomically, release/convert reservations, and emit `order_executed` to `user:<id>`.
   - Cancelling an `OPEN` order (`DELETE /api/dashboard/orders/:id`) or deactivating an account atomically releases reserved cash/shares and logs a `RELEASE` ledger entry.
4. **Portfolio Views & Live Quotes (`Summary.jsx`, `Orders.jsx`, `Holdings.jsx`, `Positions.jsx`, `WatchList.jsx`):**
   - `Dashboard` subscribes to `useLivePrices()`, receiving `price_snapshot` on connect and incremental `price_update` ticks every second to compute live unrealized P&L and equity without reloading REST endpoints on every tick.
5. **PaperKite AI (`AIChatbot.jsx`, `routes/ai.js`):**
   - On mount, the widget queries `GET /api/ai/status`.
   - If `GEMINI_API_KEY` is set (`configured: true`), the user confirms the Data Sharing Disclosure and chats through `POST /api/ai/chat` (Google Gemini `gemini-2.5-flash` with read-only simulated portfolio context).
   - If `GEMINI_API_KEY` is not set (`configured: false`), the widget switches to **Built-in simulator assistant** mode, querying `GET /api/dashboard/summary` to answer portfolio overview, losing positions, biggest holding/position, cash/orders, and order-type questions locally without external keys.
6. **Admin Operations (`routes/admin.js`, `src/admin/*`):**
   - Uses `SystemLock` singletons for one-time `/api/admin/bootstrap` and serialized admin role changes (`admin_roster_lock`), case-insensitive `normalizeObjectId()` checks to block self-deactivation/self-deletion, automatic cancellation of pending orders on user deactivation, and sequential transactional cleanup across all collections on user deletion.

---

## Directory Structure

```text
zerodha-clone/
├── README.md
├── docs/
│   ├── AUDIT.md                                 # Historical initial audit notes
│   └── REVIEW_REPORT.md                         # Final audit findings, fixes & verification report
├── backend/
│   ├── .env.example                             # Backend environment variable template
│   ├── .gitignore
│   ├── package.json
│   ├── package-lock.json
│   ├── vitest.config.mjs
│   ├── index.js                                 # Server bootstrap, Socket.IO, marketEngine, SerializedOrderMatcher
│   ├── app.js                                   # Express app, Helmet, CORS, /api/health, /api/ready, route mounting
│   ├── socket.js                                # Socket.IO JWT auth & price_snapshot / price_update / order_executed events
│   ├── config/
│   │   └── env.js                               # Startup env validation & WEAK_SECRET_PATTERNS checks
│   ├── data/
│   │   └── instruments.js                       # 87 canonical NSE/BSE instruments & legacy symbol alias map
│   ├── middleware/
│   │   ├── auth.js                              # verifyToken, verifyAdmin & tokenVersion/isActive enforcement
│   │   ├── errorHandler.js                      # 404 & centralized API error formatter
│   │   └── rateLimiters.js                      # Auth, password-change, trading, AI & admin bootstrap rate limiters
│   ├── models/
│   │   ├── User.js                              # Account profile, role, tokenVersion, fundsPaise, reservedFundsPaise
│   │   ├── Instrument.js                        # Canonical instrument catalogue schema & syncInstruments()
│   │   ├── Holding.js                           # CNC delivery holdings (paise cost basis + reservedQty invariant)
│   │   ├── Position.js                          # MIS intraday positions (paise cost basis + reservedQty invariant)
│   │   ├── Order.js                             # MARKET/LIMIT orders, idempotencyFingerprint, createdAtSeq
│   │   ├── LedgerEntry.js                       # Immutable financial ledger (DEPOSIT, BUY, SELL, RESERVE, RELEASE, ADMIN_ADJUSTMENT)
│   │   ├── Watchlist.js                         # Per-user canonical symbol watchlist
│   │   └── SystemLock.js                        # Singleton DB locks (initial_admin_bootstrap, admin_roster_lock)
│   ├── routes/
│   │   ├── auth.js                              # /api/auth/* (signup, login, logout, me, profile, change-password)
│   │   ├── market.js                            # /api/market/* (instruments catalogue, live snapshot, single quote)
│   │   ├── dashboard.js                         # /api/dashboard/* (summary, orders, holdings, positions, funds, ledger, watchlist)
│   │   ├── admin.js                             # /api/admin/* (bootstrap, stats, users CRUD/funds, orders)
│   │   └── ai.js                                # /api/ai/* (status disclosure + consented Gemini chat endpoint)
│   ├── services/
│   │   ├── marketEngine.js                      # 1-second random-walk price simulator & monotonic tick sequence
│   │   ├── orderService.js                      # Transactional BUY/SELL execution, matching, cancellation, funds, reconciliation
│   │   └── orderMatcher.js                      # SerializedOrderMatcher bounded queue & overflow envelope coalescing
│   ├── scripts/
│   │   ├── seed.js                              # Syncs 87 instruments; optionally seeds demo trader
│   │   ├── migrate.js                           # Raw BSON legacy migration (--dry-run supported, alias merges, ledger backfill)
│   │   └── bootstrap-admin.js                   # Operator CLI for creating/resetting admin credentials
│   ├── utils/
│   │   ├── dbTransaction.js                     # MongoDB replica-set session.withTransaction wrapper
│   │   ├── money.js                             # Strict paise conversion & INR formatting helpers
│   │   └── validation.js                        # Case-insensitive ObjectId normalization, symbol/name/email/phone/password validators
│   └── tests/
│       ├── setup.js                             # Replica-set Vitest test setup
│       ├── auth.test.js                         # Auth, password change, logout revocation & socket auth tests
│       ├── market_watchlist.test.js             # Canonical instruments & watchlist API tests
│       ├── trading.test.js                      # Atomicity, idempotency, MIS/CNC isolation, matcher & limit execution tests
│       ├── admin_ai.test.js                     # Admin bootstrap/CRUD & AI status/consent validation tests
│       └── migration_and_admin_regressions.test.js # Concurrency, ObjectId casing, deactivation release & raw BSON migration tests
└── frontend/
    ├── .env.example                             # Frontend VITE_BACKEND_URL template
    ├── .gitignore
    ├── index.html
    ├── package.json
    ├── package-lock.json
    ├── vercel.json                              # Vercel SPA rewrite configuration
    ├── vite.config.js                           # Vite dev server (:5173) & /api + /socket.io proxy to :3002
    ├── vitest.config.js                         # jsdom Vitest configuration
    ├── public/
    │   └── favicon.svg
    └── src/
        ├── main.jsx                             # Router, AuthProvider, Protected/Admin/Guest route guards & SessionRecovery
        ├── index.css                            # Global styling & responsive layout rules
        ├── context/
        │   ├── AuthContext.jsx                  # Session bootstrap, login/signup/logout, token persistence & socket token sync
        │   └── GeneralContext.jsx               # Buy/Sell modal state & portfolio refresh callbacks
        ├── hooks/
        │   ├── useLivePrices.js                 # Singleton Socket.IO live tick client & syncLiveSocketToken()
        │   └── useMarketCatalogue.js            # Fetches & filters canonical instrument catalogue
        ├── utils/
        │   ├── api.js                           # Axios instance, bearer token injection & 401 session-clear handling
        │   └── config.js                        # Normalized VITE_BACKEND_URL configuration
        ├── components/
        │   ├── ErrorBoundary.jsx                # Top-level React error boundary
        │   ├── StateFeedback.jsx                # Reusable loading, empty & error banners
        │   └── StockSearch.jsx                  # Debounced symbol autocomplete search
        ├── landing_page/
        │   ├── Navbar.jsx
        │   ├── Footer.jsx
        │   ├── pages.jsx                        # About, Products, Pricing, Support & 404 views
        │   ├── home/
        │   │   └── HomePage.jsx
        │   └── signup/
        │       ├── Login.jsx
        │       └── Signup.jsx
        ├── dashboard/
        │   ├── Dashboard.jsx                    # Main simulator shell, sidebar, live market indicator & Watchlist
        │   ├── Summary.jsx                      # Equity overview, Donut allocation chart, Holdings/Positions & recent orders
        │   ├── WatchList.jsx                    # Live watchlist + quick Buy/Sell/Remove actions
        │   ├── Markets.jsx                      # Searchable 87-instrument live simulator board
        │   ├── Orders.jsx                       # Order book & OPEN limit cancellation
        │   ├── Holdings.jsx                     # CNC delivery holdings & P&L
        │   ├── Positions.jsx                    # MIS intraday positions & P&L
        │   ├── Funds.jsx                        # Virtual INR deposit & LedgerEntry history
        │   ├── Profile.jsx                      # Profile update & password rotation
        │   ├── BuyActionWindow.jsx              # Idempotent MARKET/LIMIT BUY modal
        │   ├── SellActionWindow.jsx             # Idempotent MARKET/LIMIT SELL modal
        │   └── AIChatbot.jsx                    # PaperKite AI widget (Gemini mode + built-in portfolio assistant fallback)
        ├── admin/
        │   ├── AdminLayout.jsx                  # Admin sidebar, navigation & logout shell
        │   ├── AdminDashboard.jsx               # 7-day registrations chart & order breakdown
        │   ├── AdminUsers.jsx                   # Trader search, filters, pagination & quick actions
        │   ├── AdminUserDetail.jsx              # Holdings, positions, ledger, fund adjustment & user deletion
        │   └── AdminOrders.jsx                  # Platform-wide order book with status/mode filters
        └── tests/
            ├── setup.js
            ├── AuthAndApi.test.jsx              # Auth interceptor, password change 400 vs 401 & transient 503 recovery tests
            ├── LiveSocketLifecycle.test.jsx     # Socket token refresh on password change regression test
            ├── StockSearch.test.jsx             # Search input & keyboard navigation test
            └── TradingAndSummary.test.jsx       # Portfolio math, idempotency retries & AI chatbot fallback/consent tests
```

---

## Prerequisites & Replica Set Requirement

Because order placement, limit reservation, cancellation, user deletion, and admin fund adjustments use **MongoDB multi-document ACID transactions** (`session.withTransaction`), MongoDB **must** run as a replica set:
- **Production (MongoDB Atlas):** M0/dedicated Atlas clusters run as replica sets by default.
- **Local Development:** Start `mongod` with `--replSet rs0` and run `rs.initiate()` once:
  ```bash
  mongod --dbpath ./data/db --port 27017 --replSet rs0
  ```
  Then in `mongosh`:
  ```js
  rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27017" }] })
  ```

---

## Local Setup

### 1. Backend
```bash
cd backend
npm ci
cp .env.example .env
```
Edit `backend/.env` with a valid `MONGO_URI` (replica set) and a strong `JWT_SECRET` (minimum 16 chars in dev, 32+ chars in production; never reuse placeholder values).

Useful backend scripts:
```bash
npm run dev                        # Start API + Socket.IO server with nodemon on PORT (default 3002)
npm start                          # Start API + Socket.IO server
npm run seed                       # Sync 87 instruments (optional demo user: SEED_DEMO_EMAIL, SEED_DEMO_PASSWORD, SEED_DEMO_NAME, SEED_DEMO_FUNDS)
node scripts/migrate.js --dry-run  # Preview legacy rupee/symbol migration changes safely before writing
npm run migrate                    # Backfill legacy balances/symbols/ledger (back up with mongodump first)
npm run bootstrap-admin            # Operator CLI to create/update admin via ADMIN_EMAIL, ADMIN_PASSWORD, optional ADMIN_NAME
npm test                           # Run Vitest + Supertest integration suite (requires replica-set MongoDB)
```

### 2. Frontend
```bash
cd frontend
npm ci
npm run dev                        # Starts Vite dev server on http://localhost:5173 (proxies /api and /socket.io to :3002)
```
*(If `npm ci` hits file-lock errors on Windows npm v10, use `npm install --no-audit --no-fund`.)*

Frontend verification commands:
```bash
npm test                           # Run Vitest + React Testing Library component tests
npm run build                      # Build production bundle in dist/
```

---

## Deployment

### Backend
Deploy `backend/` to a Node hosting service (e.g., Render, Railway, Fly.io) with:
- `MONGO_URI`: MongoDB Atlas replica-set connection string
- `JWT_SECRET`: Strong random secret (32+ chars)
- `NODE_ENV=production`
- `FRONTEND_URL`: Exact deployed frontend origin (e.g., `https://zerodha-clone-flax.vercel.app`)
- `FRONTEND_URLS` (optional): Comma-separated additional allowed origins
- `ADMIN_SETUP_KEY` (optional): High-entropy key (24+ chars) for one-time `/api/admin/bootstrap`
- `GEMINI_API_KEY` (optional): Enables external Google Gemini `gemini-2.5-flash` responses in PaperKite AI (built-in simulator portfolio assistant works even without it)
- `MARKET_SIM_SEED` (optional): Deterministic seed for simulated market prices

### Frontend
Deploy `frontend/` (e.g., Vercel, Netlify) with:
- Build command: `npm run build`, output directory: `dist`
- `VITE_BACKEND_URL`: Exact deployed backend origin (without trailing slash; see [frontend/.env.example](file:///c:/Users/HEET/Desktop/zerodha-clone/frontend/.env.example))
- [frontend/vercel.json](file:///c:/Users/HEET/Desktop/zerodha-clone/frontend/vercel.json) includes the SPA fallback rewrite (`/(.*) -> /index.html`) so deep-linked routes refresh cleanly.

---

## API Reference

### Health & Market — `/api`
| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| GET | `/api/health` | Service liveness check | Public |
| GET | `/api/ready` | Database readiness check | Public |
| GET | `/api/market/instruments` | Canonical simulated instrument list (`?search=`) | Public |
| GET | `/api/market/snapshot` | Full simulated quote map + sequence number | Public |
| GET | `/api/market/instruments/:symbol` | Single simulated quote | Public |

### Auth — `/api/auth`
| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| POST | `/api/auth/signup` | Register trader account | Public |
| POST | `/api/auth/login` | Authenticate and issue JWT | Public |
| POST | `/api/auth/logout` | Increment `tokenVersion` to revoke active JWTs | User |
| GET | `/api/auth/me` | Current user profile | User |
| PUT | `/api/auth/profile` | Update allowlisted `name` and `phone` | User |
| PUT | `/api/auth/change-password` | Update password and rotate `tokenVersion` | User |

### Dashboard — `/api/dashboard`
| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| GET | `/api/dashboard/summary` | Funds, holdings, positions, and recent orders | User |
| GET | `/api/dashboard/holdings` | CNC holdings enriched with live simulated quotes | User |
| GET | `/api/dashboard/positions` | MIS positions enriched with live simulated quotes | User |
| GET | `/api/dashboard/orders` | User order history | User |
| POST | `/api/dashboard/orders` | Place `MARKET` or `LIMIT` order (`CNC` or `MIS`), supports `X-Idempotency-Key` | User |
| DELETE | `/api/dashboard/orders/:id` | Cancel an `OPEN` limit order and release reserved funds/shares | User |
| GET | `/api/dashboard/funds` | Available & reserved virtual INR balances | User |
| POST | `/api/dashboard/funds/add` | Add virtual INR funds (writes `DEPOSIT` ledger entry), supports `X-Idempotency-Key` | User |
| GET | `/api/dashboard/ledger` | Paginated virtual ledger history | User |
| GET | `/api/dashboard/watchlist` | Watchlist enriched with live simulated quotes | User |
| POST | `/api/dashboard/watchlist` | Add canonical symbol to watchlist | User |
| DELETE | `/api/dashboard/watchlist/:id` | Remove watchlist item by ID | User |

### AI — `/api/ai`
| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| GET | `/api/ai/status` | Reports whether external Gemini AI is configured + consent disclosure | User |
| POST | `/api/ai/chat` | Educational portfolio Q&A via Gemini (requires `consentAccepted: true`) | User |

### Admin — `/api/admin`
| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| POST | `/api/admin/bootstrap` | One-time initial admin creation (requires `ADMIN_SETUP_KEY`) | Setup Key |
| GET | `/api/admin/stats` | UTC platform stats, 7-day registrations, order breakdown | Admin |
| GET | `/api/admin/users` | Paginated, filtered trader list | Admin |
| GET | `/api/admin/users/:id` | Trader profile, holdings, positions, paginated orders, recent ledger | Admin |
| PUT | `/api/admin/users/:id` | Update `isActive`, `kycStatus`, `name`, `phone`, or `funds` (with ledger entry) | Admin |
| DELETE | `/api/admin/users/:id` | Atomically delete trader and all owned records | Admin |
| GET | `/api/admin/orders` | Paginated, filtered platform order book | Admin |

### WebSocket Events (Socket.IO)
- Handshake requires active JWT via `auth: { token }`.
- `price_snapshot` (Server -> Client): Initial `{ seq, isSimulated, updatedAt, prices }` map.
- `price_update` (Server -> Client): Incremental `{ seq, isSimulated, updatedAt, prices }` tick every 1 second.
- `order_executed` (Server -> Client): Emitted to `user:<id>` when a pending `OPEN` limit order fills.

---

## Known Limitations
- Market quotes are generated by a deterministic-capable random-walk simulator (`backend/services/marketEngine.js`), not real NSE/BSE exchange feeds.
- Transactions require a MongoDB replica set (standalone MongoDB instances without `--replSet` do not support multi-document transactions).
- Only whole-share equity `MARKET` and `LIMIT` orders on `CNC` and `MIS` products are supported; derivatives (`F&O`), short-selling without existing holdings/positions, and stop-loss (`SL`/`SL-M`) orders are intentionally excluded.
