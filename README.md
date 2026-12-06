# PaperKite — Educational Paper-Trading Simulator

PaperKite is an educational full-stack equity paper-trading simulator built with React, Vite, Express, MongoDB, and Socket.IO. Inspired by modern Indian brokerage dashboards (such as Zerodha Kite), it demonstrates transactional order execution, integer-paise virtual ledger accounting, simulated WebSocket market quotes, and role-based portfolio administration.

> **Disclaimer:** PaperKite is an independent educational project. It is **not** affiliated with Zerodha Broking Ltd, NSE, BSE, or SEBI. All funds are virtual INR, all market prices are server-simulated, and no real money, real trades, or real financial advice are involved.

---

## Key Features

### Trader Simulator
- **Authentication & Session Security:** Signup, login, logout token revocation, password change invalidating prior sessions (`tokenVersion`), and active-account enforcement on both HTTP routes and Socket.IO connections.
- **Canonical Simulated Market Feed:** 87 canonical NSE/BSE equity instruments served from `/api/market/instruments` and streamed over Socket.IO with monotonic sequence numbers (`seq`), session high/low ranges, and live connection-status indicators.
- **Atomic Order Execution (`MARKET` & `LIMIT`):**
  - Whole-share integer quantities (`1–1,000,000`).
  - `MARKET` orders fill immediately at the server-owned simulated price (client execution prices are ignored).
  - `LIMIT` orders execute immediately if marketable, or remain `OPEN` with virtual funds (`BUY`) or shares (`SELL`) reserved until matched by simulated market ticks or cancelled.
  - Only `OPEN` orders can be cancelled; executed/cancelled orders cannot have history rewritten.
- **Strict Product Isolation (`CNC` & `MIS`):**
  - `CNC` (Delivery) trades manage `Holding` records.
  - `MIS` (Intraday) trades manage `Position` records.
  - Selling never falls back across products.
- **Integer-Paise Accounting & Ledger:** All monetary calculations run in integer paise (`1 INR = 100 paise`) inside MongoDB replica-set transactions, writing an auditable `LedgerEntry` for every deposit, trade fill, reservation, cancellation release, and admin fund adjustment.
- **Watchlist:** Stores canonical symbol + exchange and displays live server-simulated quotes.
- **Optional Educational AI Chat:** Uses Google Gemini when `GEMINI_API_KEY` is configured, requires explicit user consent before sending simulated portfolio context externally, and degrades cleanly when unconfigured.

### Admin Console
- **One-Time Fail-Closed Bootstrap:** `POST /api/admin/bootstrap` requires a high-entropy `ADMIN_SETUP_KEY` (24+ chars), uses timing-safe comparison, and permanently locks once an admin exists.
- **Platform Stats:** UTC-aligned 7-day trader registration chart (excluding admins) and order status breakdown (`EXECUTED`, `OPEN`, `CANCELLED`, `REJECTED`).
- **Trader Management:** Debounced search (regex-escaped), status/verification filters, paginated order history, holdings, positions, ledger inspection, ledger-backed virtual fund adjustments, and atomic user deletion across all owned collections.

---

## Tech Stack

| Layer | Technology |
|-------|------------|
| Frontend | React 18, Vite 5, React Router v6, Chart.js, Axios, Socket.IO Client |
| Backend | Node.js, Express 4, Socket.IO 4, Mongoose 8, Helmet, express-rate-limit, bcryptjs, jsonwebtoken |
| Database | MongoDB 7+ (Replica Set required for multi-document ACID transactions) |
| Testing | Vitest, Supertest, React Testing Library, jsdom |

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
Edit `backend/.env` with a valid `MONGO_URI` (replica set) and a strong `JWT_SECRET` (minimum 16 chars in dev, 32+ chars in production).

Useful backend scripts:
```bash
npm run dev              # Start API + Socket.IO server with nodemon on PORT (default 3002)
npm start                # Start API + Socket.IO server
npm run seed             # Sync canonical instruments (optional demo user via SEED_DEMO_EMAIL & SEED_DEMO_PASSWORD)
npm run migrate          # Backfill legacy rupee balances / symbols into canonical paise schema
npm run bootstrap-admin  # Operator CLI to create/update an admin via ADMIN_EMAIL & ADMIN_PASSWORD env vars
npm test                 # Run Vitest + Supertest integration suite (requires replica-set MongoDB)
```

### 2. Frontend
```bash
cd frontend
npm ci
npm run dev              # Starts Vite dev server on http://localhost:5173 (proxies /api and /socket.io to :3002)
```

Frontend verification commands:
```bash
npm test                 # Run Vitest + React Testing Library component tests
npm run build            # Build production bundle in dist/
```

---

## Deployment

### Backend
Deploy `backend/` to a Node hosting service (e.g., Render, Railway, Fly.io) with:
- `MONGO_URI`: MongoDB Atlas replica-set connection string
- `JWT_SECRET`: Strong random secret (32+ chars)
- `NODE_ENV=production`
- `FRONTEND_URL`: Exact deployed frontend origin (e.g., `https://your-app.vercel.app`)
- `ADMIN_SETUP_KEY` (optional, remove after bootstrapping first admin)
- `GEMINI_API_KEY` (optional, enables AI chat)

### Frontend
Deploy `frontend/` (e.g., Vercel, Netlify) with:
- Build command: `npm run build`, output directory: `dist`
- `VITE_BACKEND_URL`: Exact deployed backend origin (without trailing slash)
- `frontend/vercel.json` includes the SPA fallback rewrite (`/(.*) -> /index.html`) so deep-linked routes refresh cleanly.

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
| POST | `/api/dashboard/funds/add` | Add virtual INR funds (writes `DEPOSIT` ledger entry) | User |
| GET | `/api/dashboard/ledger` | Paginated virtual ledger history | User |
| GET | `/api/dashboard/watchlist` | Watchlist enriched with live simulated quotes | User |
| POST | `/api/dashboard/watchlist` | Add canonical symbol to watchlist | User |
| DELETE | `/api/dashboard/watchlist/:id` | Remove watchlist item by ID | User |

### AI — `/api/ai`
| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| GET | `/api/ai/status` | Reports whether Gemini AI is configured + consent disclosure | User |
| POST | `/api/ai/chat` | Educational portfolio Q&A (requires `consentAccepted: true`) | User |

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
