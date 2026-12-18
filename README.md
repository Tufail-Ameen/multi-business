# ShopLedger

Multi-tenant invoicing and shop ops for retail, wholesale, and service businesses — invoices, stock, clients, purchases, rate lists, team roles, and isolated workspaces on one platform.

**Live demo:** [https://multi-business-ebon.vercel.app](https://multi-business-ebon.vercel.app)

---

## Problem

Small shops juggle billing, stock, and customers across notebooks or single-tenant tools. Owners need:

- Professional invoices with paid/pending tracking
- Stock that updates with every sale
- Multiple companies without leaking data between them
- Team access limited by role (invoicing, inventory, orders, or owner)

This repo is that system: a React POS UI plus a NestJS + MongoDB API with real multi-tenant isolation. Express (`node-learning` on `:5001`) stays available in parallel during the Nest migration.

---

## Architecture

```
┌─────────────────────┐     JWT + X-Business-Id      ┌──────────────────────┐
│  react-invoice-app  │ ───────────────────────────► │   shopledger-api     │
│  CRA · RTK Query    │                              │  NestJS · MongoDB    │
│  :3000              │ ◄─────────────────────────── │  :5002               │
└─────────────────────┘         REST JSON            └──────────┬───────────┘
                                                                │
                                                     Platform admin
                                                     └── Businesses (tenants)
                                                           └── Memberships + roles
                                                                 └── Clients, catalog,
                                                                     invoices, stock,
                                                                     purchases, orders
```

| Layer | Responsibility |
|-------|----------------|
| Frontend | Auth, business switcher, invoices, stock, clients, purchases, rate lists, public store/rate pages |
| API | JWT access/refresh, tenant middleware, RBAC permissions, inventory ledger, audit |
| Data | MongoDB (native driver) — tenant-scoped collections filtered by `businessId` |

---

## Stack

| Area | Tech |
|------|------|
| Frontend | React 18, React Router, Redux Toolkit + RTK Query, Formik/Yup, Axios, Bootstrap/custom CSS |
| Backend | NestJS, TypeScript, MongoDB (Mongoose connection + native collections) |
| Auth | HS256 JWT (access + refresh), scrypt passwords |
| Deploy | Frontend on Vercel · API (Vercel/server-ready) |

---

## Features

- Multi-business registration and workspace isolation
- Invoices (draft / pending / paid / cancel) with stock impact
- Products, categories, stock movements, low-stock awareness
- Clients, suppliers, purchases, purchase rates
- Rate lists + public store / public rate list pages
- Team users, roles, and permissions
- Platform admin for managing businesses

---

## Run locally

Use **npm** only (no yarn).

```bash
git clone https://github.com/Tufail-Ameen/multi-business.git
cd multi-business
npm install
npm run install:all
```

Copy env files:

```bash
cp shopledger-api/.env.example shopledger-api/.env
cp node-learning/.env.example node-learning/.env
cp react-invoice-app/.env.example react-invoice-app/.env
```

Set at least `MONGODB_URI`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` in `shopledger-api/.env` (same values as the Express API). Leave `REACT_APP_API_BASE_URL` empty locally so CRA proxies to Nest on `:5002`.

```bash
npm run dev
```

- Frontend: [http://localhost:3000](http://localhost:3000)
- Nest API: [http://127.0.0.1:5002](http://127.0.0.1:5002)
- Legacy Express API (optional, parallel): [http://127.0.0.1:5001](http://127.0.0.1:5001) via `npm run dev:express`

### Demo login (seeded / test env)

| Email | Password |
|-------|----------|
| `owner@invoice.test` | `Password123!` |

---

## Screenshots

### Landing

![Landing — ShopLedger](docs/screenshots/landing.png)

### Login

![Login](docs/screenshots/login.png)

---

## Repo layout

```
shopledger/              # product name (local folder may still be multi-business)
├── react-invoice-app/   # ShopLedger web (CRA)
├── shopledger-api/      # ShopLedger NestJS API (TypeScript) — new
├── node-learning/       # Legacy Express API (port 5001)
├── product-photos/      # Sample catalog images
├── docs/screenshots/    # README screenshots
└── package.json         # npm run install:all · npm run dev · npm run dev:nest
```

Deeper docs:

- [node-learning/docs/BUSINESS_ERP_ARCHITECTURE.md](node-learning/docs/BUSINESS_ERP_ARCHITECTURE.md)
- [react-invoice-app/docs/API_CONTRACT.md](react-invoice-app/docs/API_CONTRACT.md)

---

## Scripts

| Command | What it does |
|---------|----------------|
| `npm run install:all` | Install root + frontend + Express + Nest deps |
| `npm run dev` | Start Nest API on `:5002`, then CRA (proxied to Nest) |
| `npm run dev:nest` | Start Nest API only |
| `npm run dev:express` | Start the legacy Express API on `:5001` |
| `npm test` (in `node-learning/`) | Unit + in-memory integration tests |

---

## License

Private/learning project unless otherwise noted. Ask before redistributing.
