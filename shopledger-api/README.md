# ShopLedger API

NestJS (TypeScript) API for ShopLedger — multi-tenant POS / shop ops.

Phases 1–3: env + Mongo, auth/guards, and feature modules (clients, catalog, team, purchases, invoices, orders, rate lists, platform, uploads). Phase 4: the React app talks to this API on port 5002.

## Setup

```bash
cp .env.example .env
# Reuse MONGODB_URI + JWT secrets from node-learning/.env; keep PORT=5002
npm install
npm run start:dev
```

- API: http://127.0.0.1:5002  
- Liveness: `GET /health`  
- Readiness (Mongo ping): `GET /ready`  
- Auth: `POST /register`, `POST /login`, `GET /auth/me`, `POST /auth/refresh`, `POST /auth/logout`

## Env (same keys as Express API)

| Variable | Notes |
|----------|--------|
| `MONGODB_URI` | Required |
| `MONGODB_DB` | Default `InvoiceApp` |
| `PORT` | Default `5002` (Express uses `5001`) |
| `CORS_ORIGIN` | Comma-separated origins |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Required — same format as Express |

## Scripts

| Command | What it does |
|---------|----------------|
| `npm run start:dev` | Watch mode |
| `npm run start` | One-shot start |
| `npm test` | Unit tests |
| `npm run test:e2e` | E2E (needs valid `.env` + Mongo) |
