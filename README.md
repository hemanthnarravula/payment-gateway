# Acme Payment Gateway

A Stripe-style, open-source payment gateway monorepo: merchant dashboard, custom auth
(SSO + magic link + passkeys + OIDC), a Hono + Drizzle API on PostgreSQL, a hosted checkout page,
a zero-dependency Node SDK, and Fumadocs developer documentation.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-blue.svg)](https://www.typescriptlang.org)
[![Next.js](https://img.shields.io/badge/Next.js-16-black.svg)](https://nextjs.org)
[![Hono](https://img.shields.io/badge/Hono-%F0%9F%94%A5-orange.svg)](https://hono.dev)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791.svg)](https://www.postgresql.org)

## Features

- **Hosted checkout** (`/pay/<checkout-session-id>`) — card payments via Cybersource Flex
  Microform (PAN never touches our servers) with a demo fallback (test cards), Apple Pay /
  Google Pay wallet buttons, saved-card picker, and per-org **branding** (logo + accent color)
- **Stripe-style sessions** — `pg.checkout.sessions.create({ amount, customerEmail })` returns
  `{ id, url }`; the session id is the secret in the pay link (≠ transaction id)
- **Transactions** — CRUD, search, CSV export, pagination, stats, customers rollup
- **Authorize + capture** (`capture: "manual"` → `requires_capture` → capture/void), refunds
  (full/partial), **two-person approval** for refunds & payouts (Approvals queue)
- **Disputes, saved payment methods, balance & payouts**
- **Signed webhooks** with retry/backoff, delivery log, re-deliver, SSRF guard; OpenAPI 3.1 at
  `GET /api/openapi.json`
- **Custom auth** (no Better Auth): organizations + roles (owner/admin/member), multi-org with a
  sidebar switcher, session cookies, `pg_live_…` API keys with scopes, magic link, passkeys,
  generic OIDC (e.g. Microsoft Entra), SSO between dashboard and auth app
- **Per-org PSP connections** (Cybersource/Adyen credentials, AES-256-GCM encrypted at rest)
- **Audit log** of every sensitive action; security headers, rate limits, CSV-injection escaping
- **Docs site** (Fumadocs) with API reference, guides, and `llms.txt`

## Architecture

```
apps/web       :3000  Merchant dashboard (Next.js 16) — overview, transactions, payment links,
                      customers, payment methods, balance & payouts, disputes, approvals,
                      webhooks, organizations, settings, help/feedback; cmd+k palette,
                      floating feedback popover, org switcher in the sidebar
apps/auth      :3002  Login/signup UI (password, magic link, passkey) + SSO resolve
apps/api       :3001  Hono API + Drizzle/Postgres — all business logic, webhooks, audit
apps/checkout  :3003  Hosted pay page /pay/<checkout-session-id>
apps/docs      :3004  Developer documentation (Fumadocs)
packages/ui           @workspace/ui — shadcn/base-ui design system + shared format helpers
packages/auth         @workspace/auth — custom auth: users/sessions/orgs/memberships/keys/
                      passkeys/magic links/OIDC/audit, Hono routers + middleware
packages/sdk          @workspace/sdk — Node SDK (zero runtime deps): PgClient
```

Browser apps call same-origin `/api/*`, which each Next app rewrites to the Hono server
(`API_URL`, default `http://localhost:3001`). Server Components fetch `${API_URL}/api/...`
directly and forward the `cookie` header. The `session` cookie (httpOnly) is shared across
localhost ports, so one login works on :3000/:3002/:3001.

## Quickstart

**Prerequisites:** Node ≥ 20.9, [pnpm](https://pnpm.io) 11 (`corepack enable`), PostgreSQL 16+
locally on :5432.

```bash
# 1. Install dependencies
pnpm install

# 2. Create the database and configure env
createdb pg_app
cp apps/api/.env.example apps/api/.env   # set DATABASE_URL=postgres://<you>@localhost:5432/pg_app
# (optional but recommended) generate a PSP-credentials key:
# node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"  → PSP_CREDENTIALS_KEY

# 3. Run migrations (and optionally seed an "acme" org + SSO client "web")
pnpm --filter api db:migrate
pnpm --filter api db:seed

# 4. Start everything (turbo)
pnpm dev
```

| App        | URL                     | What                                          |
| ---------- | ----------------------- | --------------------------------------------- |
| Dashboard  | http://localhost:3000   | merchant UI (SSO login lands here)            |
| API        | http://localhost:3001   | Hono API; `GET /api/openapi.json`             |
| Auth       | http://localhost:3002   | login/signup (password, magic link, passkey)  |
| Checkout   | http://localhost:3003   | hosted pay page `/pay/<checkout-session-id>`  |
| Docs       | http://localhost:3004   | Fumadocs at `/docs`                           |

Sign up at http://localhost:3002 (or via the dashboard's SSO flow), then `pnpm --filter api db:seed`
makes your user an **owner** of the seeded "Acme" org and registers the `web` SSO client.

**Test cards** (demo processor / test mode): `4242 4242 4242 4242` succeeds (any future expiry,
any CVC) · `4000 0000 0000 0002` is declined.

## Using the SDK

```ts
import { PgClient } from "@workspace/sdk"

const pg = new PgClient({ apiKey: "pg_live_…" }) // baseUrl defaults to http://localhost:3001

// Stripe-style: one call creates the checkout session (and the payment behind it)
const session = await pg.checkout.sessions.create({
  amount: 42.5,
  currency: "USD",
  customerEmail: "buyer@example.com",
  // capture: "manual" → authorize only; capture later:
})
// session.url → http://localhost:3003/pay/<session.id> — send this to the customer

await pg.transactions.list({ status: "succeeded" })
const req = await pg.transactions.refund(txId, { amount: 5 }) // 202 → pending approval
await pg.approvals.approve(req.approval.id)                     // owner/admin executes it
await pg.balance.get(orgId)
await pg.payouts.create({ orgId, amount: 10 })
await pg.disputes.list(orgId)
// errors throw PgApiError { status, data }
```

See [packages/sdk/README.md](packages/sdk/README.md) and http://localhost:3004/docs/sdks.

## Development

| Command                            | What                                        |
| ---------------------------------- | ------------------------------------------- |
| `pnpm dev`                         | all five apps (turbo)                       |
| `pnpm build`                       | production build                            |
| `pnpm test`                        | node:test + tsx, tests next to the code     |
| `pnpm typecheck && pnpm lint`      | gates — run before committing               |
| `pnpm format`                      | prettier (no semicolons, sorted classes)   |
| `pnpm --filter api db:generate`    | new migration from schema changes           |
| `pnpm --filter api db:migrate`     | apply migrations                            |
| `pnpm --filter api db:seed`        | seed org + SSO client                       |

Repo rules live in [AGENTS.md](AGENTS.md) — notably: components come from `@workspace/ui` (add via
the shadcn CLI), and **every change must update the docs** (`apps/docs/content/docs/**`), the SDK
README, and AGENTS.md.

## Project structure

```
apps/
  api/        Hono routes (src/routes), Drizzle schema (src/db/schema.ts), migrations (drizzle/),
              PSP adapters (src/psp), webhooks/audit/rate-limit/sweeper (src/lib), tests next to code
  web/        dashboard: app/ routes, components/, lib/api.ts (server fetchers)
  auth/       login UI + SSO resolve
  checkout/   hosted pay page
  docs/       Fumadocs content in content/docs/**
packages/
  ui/         design system (shadcn/base-ui) + globals.css + lib/format.ts
  auth/       auth schema + password/session/api-key/magic-link/webauthn/oidc + Hono routers
  sdk/        zero-dep Node SDK + tests
```

## Security

See [apps/docs/content/docs/security.mdx](apps/docs/content/docs/security.mdx) (served at
`/docs/security`): scrypt password hashing, SHA-256-hashed API keys and session tokens,
AES-256-GCM for PSP credentials at rest, strict SSO redirect validation + one-time state binding,
per-IP rate limits on auth/pay, timing-safe comparisons, webhook signature + SSRF guard,
CSV formula escaping, CSP/security headers on every Next app, mandatory
`PSP_CREDENTIALS_KEY` in production. Report vulnerabilities privately — see
[SECURITY.md](apps/docs/content/docs/security.mdx).

## Deploy on Vercel

The repo is Vercel-ready: five projects (docs / dashboard / auth / checkout as Next.js apps with per-app root directories, the Hono API as a serverless catch-all function via root `vercel.json` + `api/[...path].ts`), Postgres on Neon/Vercel Postgres, and `COOKIE_DOMAIN` support for SSO across subdomains. Step-by-step: [apps/docs/content/docs/deployment.mdx](apps/docs/content/docs/deployment.mdx) (also served at `/docs/deployment` once deployed).

## Docs

Developer docs are served at http://localhost:3004/docs once `pnpm dev` runs — quickstart, API
reference (also machine-readable at `GET /api/openapi.json`), hosted checkout, webhooks, SDK,
testing, security.

## License

[MIT](LICENSE) © 2026 Acme Payment Gateway contributors.
