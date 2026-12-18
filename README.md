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

This repo is that system: a React POS UI plus a Node/Express + MongoDB API with real multi-tenant isolation.

---

## Architecture

```
┌─────────────────────┐     JWT + X-Business-Id      ┌──────────────────────┐
│  react-invoice-app  │ ───────────────────────────► │    node-learning     │
│  CRA · RTK Query    │                              │  Express · MongoDB   │
│  :3000              │ ◄─────────────────────────── │  :5001               │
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
| Backend | Node.js, Express, MongoDB native driver |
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
cp node-learning/.env.example node-learning/.env
cp react-invoice-app/.env.example react-invoice-app/.env
```

Set at least `MONGODB_URI`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` in `node-learning/.env`. Keep `REACT_APP_API_BASE_URL=http://127.0.0.1:5001` for local API.

```bash
npm run dev
```

- Frontend: [http://localhost:3000](http://localhost:3000)
- Backend: [http://127.0.0.1:5001](http://127.0.0.1:5001)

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
| `npm run dev` | Start Express API then CRA (concurrently) |
| `npm run dev:nest` | Start Nest API on port 5002 |
| `npm test` (in `node-learning/`) | Unit + in-memory integration tests |

---

## License

Private/learning project unless otherwise noted. Ask before redistributing.
