import {
  createApiKeysRouter,
  createAuthRouter,
  createOrgsRouter,
  createRequireAnyAuth,
  createRequireAuth,
} from "@workspace/auth"
import { Hono } from "hono"
import { cors } from "hono/cors"

import { db } from "./db"
import { enforceApiKeyScopes } from "./lib/scopes"
import { openApiSpec } from "./openapi"
import { checkoutProtectedRoute, checkoutRoute } from "./routes/checkout"
import { feedbackRoute } from "./routes/feedback"
import { auditRoute } from "./routes/audit"
import { balanceRoute, disputesRoute, paymentMethodsRoute, payoutsRoute } from "./routes/aux"
import { approvalsRoute } from "./routes/approvals"
import { customersRoute } from "./routes/customers"
import { pspRoute } from "./routes/psp"
import { transactionsRoute } from "./routes/transactions"
import { webhooksRoute } from "./routes/webhooks"

const app = new Hono()

// Log method + path only — never query strings (magic-link tokens live in ?token=)
app.use("*", async (c, next) => {
  const start = Date.now()
  await next()
  console.log(`${c.req.method} ${new URL(c.req.url).pathname} ${c.res.status} ${Date.now() - start}ms`)
})

// CORS: allowlist of first-party origins only (no wildcard, no credentials)
const allowedOrigins = [
  process.env.APP_URL ?? "http://localhost:3000",
  process.env.AUTH_APP_URL ?? "http://localhost:3002",
  process.env.CHECKOUT_URL ?? "http://localhost:3003",
  process.env.DOCS_URL ?? "http://localhost:3004",
]
app.use(
  "/api/*",
  cors({
    origin: (origin) => (origin && allowedOrigins.includes(origin) ? origin : ""),
    allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["content-type", "authorization", "idempotency-key"],
    credentials: false,
  }),
)

app.get("/health", (c) =>
  c.json({ status: "ok", time: new Date().toISOString() }),
)
// alias when served as a Vercel serverless function (root vercel.json rewrites /health here)
app.get("/api/health", (c) =>
  c.json({ status: "ok", time: new Date().toISOString() }),
)

// Public OpenAPI 3.1 spec
app.get("/api/openapi.json", (c) => c.json(openApiSpec))

// Auth: /api/auth/* (signup, login, logout, me, magic-link, sso, passkey, oauth)
app.route("/api/auth", createAuthRouter(db))
// Hosted checkout: public (the customer only has the pay link)
// Protected session management must mount BEFORE the public router so
// /api/checkout/sessions isn't captured by the public GET /:id.
app.use("/api/checkout/sessions", createRequireAnyAuth(db))
app.use("/api/checkout/sessions/*", createRequireAnyAuth(db))
app.use("/api/checkout/sessions", enforceApiKeyScopes())
app.use("/api/checkout/sessions/*", enforceApiKeyScopes())
app.route("/api/checkout", checkoutProtectedRoute)
app.route("/api/checkout", checkoutRoute)
// Organizations + roles: /api/organizations/* (session required)
app.use("/api/organizations/*", createRequireAuth(db))
app.route("/api/organizations", createOrgsRouter(db))
// API keys: /api/keys/* (session required; keys themselves auth via Bearer)
app.use("/api/keys/*", createRequireAuth(db))
app.route("/api/keys", createApiKeysRouter(db))
// PSP connections (Cybersource/Adyen credentials per org): /api/psp-connections/* (session required)
app.use("/api/psp-connections/*", createRequireAuth(db))
app.route("/api/psp-connections", pspRoute)
// Dashboard feedback (help page): /api/feedback/* (session only)
app.use("/api/feedback/*", createRequireAuth(db))
app.route("/api/feedback", feedbackRoute)
// Webhook endpoints: /api/webhooks/* (session required)
app.use("/api/webhooks/*", createRequireAnyAuth(db))
app.use("/api/webhooks/*", enforceApiKeyScopes())
app.route("/api/webhooks", webhooksRoute)

// Transactions require a session cookie OR an API key (scoped to its org)
app.use("/api/transactions/*", createRequireAnyAuth(db))
app.use("/api/transactions/*", enforceApiKeyScopes())
app.route("/api/transactions", transactionsRoute)
// Customers (derived from transactions) — same auth + org scoping
app.use("/api/customers/*", createRequireAnyAuth(db))
app.use("/api/customers/*", enforceApiKeyScopes())
app.route("/api/customers", customersRoute)
// Audit log: /api/audit-logs?orgId= (session or API key of that org)
app.use("/api/audit-logs/*", createRequireAnyAuth(db))
app.use("/api/audit-logs/*", enforceApiKeyScopes())
app.route("/api/audit-logs", auditRoute)
// Disputes, saved payment methods, balance & payouts — same auth + scoping as transactions
for (const [prefix, route] of [
  ["/api/disputes", disputesRoute],
  ["/api/payment-methods", paymentMethodsRoute],
  ["/api/balance", balanceRoute],
  ["/api/payouts", payoutsRoute],
  ["/api/approvals", approvalsRoute],
] as const) {
  app.use(`${prefix}/*`, createRequireAnyAuth(db))
  app.use(`${prefix}/*`, enforceApiKeyScopes())
  app.route(prefix, route)
}
// Creating a checkout session requires auth (Stripe-style: session contains the payment)
// (protected router incl. GET /sessions list is mounted above, before the public routes)

app.notFound((c) => c.json({ error: "Not found" }, 404))

app.onError((err, c) => {
  console.error("Unhandled error:", err)
  return c.json({ error: "Internal server error" }, 500)
})

export type AppType = typeof app
export default app
