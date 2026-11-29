# @workspace/sdk

Node SDK for the Acme payment gateway. Zero runtime dependencies (global `fetch`, Node >= 18).

## Usage

```ts
import { PgClient } from "@workspace/sdk"

const pg = new PgClient({
  apiKey: process.env.PG_API_KEY!, // pg_live_… key from the dashboard (API keys page)
  // baseUrl: "http://localhost:3001",     // API (default)
  // checkoutUrl: "http://localhost:3003",  // hosted checkout (default)
})

// 1. Create a hosted checkout session — Stripe-style, one call.
//    The payment (transaction) is created with the session, not beforehand.
const session = await pg.checkout.sessions.create({
  amount: 25.0,
  currency: "USD",
  customerEmail: "buyer@example.com",
  description: "Order #1042",
  // optional: browser redirects after payment (?session_id= appended) / on cancel
  successUrl: "https://yourshop.com/checkout/success",
  cancelUrl: "https://yourshop.com/cart",
})
console.log(session.id) // checkout session id (≠ transaction id)
console.log(session.url) // http://localhost:3003/pay/<session.id> — send to the customer

// 2. Check payment status (public — works with the session id)
const status = await pg.checkout.sessions.get(session.id)
console.log(status.status) // "pending" | "succeeded" | …

// Transactions CRUD (org-scoped to the API key's org) for the dashboard
const list = await pg.transactions.list({ status: "succeeded" })
const one = await pg.transactions.get(session.transactionId)
// Refunds follow a two-person rule: refund() only REQUESTS (202 + pending approval);
// an owner/admin approves it, which executes the refund:
const rr = await pg.transactions.refund(one.id) // full refund request; 409 unless "succeeded"
// rr.data? no — returns { approval, transaction }; approve via a dashboard session:
await pg.approvals.approve(rr.approval.id) // executes → transaction refunded
await pg.approvals.list(orgId, "pending") // pending queue
await pg.approvals.reject(approvalId)
await pg.transactions.refund(one.id, { amount: 5 }) // partial refund request

// Manual capture: create the session with capture: "manual" → pay only authorizes
// (status "requires_capture"), then capture or void:
const s = await pg.checkout.sessions.create({ amount: 42.5, customerEmail: "b@x.dev", capture: "manual" })
await pg.transactions.capture(s.transactionId) // → "succeeded"
await pg.transactions.void(s.transactionId) // → "canceled" (409 if not pending/requires_capture)

// Disputes, saved payment methods, balance & payouts (orgId = the key's org or any member org)
await pg.disputes.list(orgId)
await pg.disputes.create({ orgId, transactionId: one.id, reason: "fraudulent" })
await pg.disputes.update(disputeId, "won")
await pg.paymentMethods.create({ orgId, transactionId: one.id }) // save a paid card
await pg.paymentMethods.list(orgId, "b@x.dev") // display fields only — never the token
await pg.paymentMethods.delete(pmId)
const bal = await pg.balance.get(orgId) // { currencies: { USD: { available, pending } } }
const pr = await pg.payouts.create({ orgId, amount: 10, currency: "USD" }) // 409 if over balance
// pr.payout is PENDING until approved: await pg.approvals.approve(pr.approval.id) → paid, po_… ref
await pg.payouts.list(orgId)

// Dashboard aggregates + customers
const stats = await pg.transactions.stats() // { byStatus, series } — 30-day daily
const customers = await pg.customers.list() // per-email summaries

// Webhooks: manage endpoints (orgId optional — defaults to the key's org), inspect deliveries,
// send a test event
const wh = await pg.webhooks.create({ url: "https://yourapp.com/hook", events: ["*"] })
console.log(wh.secret) // whsec_… shown once
await pg.webhooks.test(wh.id) // fires a synthetic webhook.test event
await pg.webhooks.deliveries(wh.orgId)
await pg.webhooks.redeliver(deliveryId) // re-send a failed delivery
```

Errors throw `PgApiError` with `.status` (HTTP code) and `.data` (response body).

Test cards on the hosted checkout: `4242 4242 4242 4242` succeeds, `4000 0000 0000 0002` is declined.
