# FarmaCenter — backend

NestJS 12 + PostgreSQL 17 (Docker) + Prisma 7. Multi-tenant, multi-branch.

## Getting started

Requires Node 24 and Docker.

```bash
npm install
cp .env.example .env      # change JWT_SECRET
npm run setup             # starts Postgres (port 5433), migrates, generates the client
npm run start:dev         # http://localhost:3000
```

## Tests

```bash
npm run test:all          # database, types, unit and e2e
npm test                  # unit only
npm run test:e2e          # e2e only (Postgres must be up)
```

The full e2e run fails if any endpoint has no successful response.

## Authentication

`POST /auth/register` creates the pharmacy, the `MAIN` branch, a register, the base roles and the administrator.
The access token (15 min) comes in the body; the refresh token travels in an `httpOnly`, `SameSite=Strict` cookie.

## Endpoints

Lists accept `?limit=&cursor=` and return `{ data, next_cursor }`.

| Route | Operations |
|---|---|
| `/health`, `/plans` | GET (public) |
| `/auth` | `register`, `login`, `refresh`, `logout`, `me`, `change-password` |
| `/tenant` | GET, PATCH |
| `/branches`, `/cash-registers` | CRUD |
| `/users` | CRUD, `PUT /:id/roles` |
| `/roles` | CRUD, `GET /permissions` |
| `/audit-logs` | GET |
| `/categories`, `/laboratories`, `/active-ingredients`, `/taxes` | CRUD |
| `/products`, `/product-ingredients`, `/product-presentations` | CRUD |
| `/branch-products`, `/branch-prices` | CRUD |
| `/suppliers`, `/customers` | CRUD |
| `/stock` | GET, `GET /movements`, `GET /alerts`, `POST /adjustments` |
| `/product-lots` | GET |
| `/stock-transfers` | GET, POST, `send`, `receive`, `cancel` |
| `/purchase-orders` | GET, POST, PATCH, `send`, `cancel` |
| `/goods-receipts` | GET, POST |
| `/prescriptions` | GET, POST, DELETE |
| `/cash-sessions` | GET, POST, `movements`, `close` |
| `/orders` | GET, POST (a client's own sale requests) |
| `/sales` | GET, POST, PATCH, `status`, `cancel`, `complete`, `void`, `returns` |
| `/invoices` | GET, POST, `PATCH /:id/status` |
| `/pos/products` | GET |
| `/reports/summary` | GET |

## Business rules

- Stock quantities are in the base unit; purchases and sales use presentations.
- Sales follow FEFO and never use expired lots.
- Prices exclude tax. Payments must add up to the exact total.
- Prescription and controlled products require the customer's prescription.
- The credit limit is cumulative: there are no repayments yet.
- A return with `cash_session_id` leaves the register as cash.

## Database

`db/migrations/001_init.sql` was generated from `../schema.json` with `scripts/generate-migration.mjs`.
Later changes go in new files (`002_*.sql`), followed by `prisma db pull` and `npm run generate`.
The API connects as `farmacenter_app`, an unprivileged role subject to Row Level Security.

## Before production

- Change the database passwords and `JWT_SECRET`.
- Set `NODE_ENV=production` so the session cookie is `Secure`.
- Serve the frontend and the API from the same origin.
- Integrate the country's electronic invoicing (`/invoices` is an internal record for now).
