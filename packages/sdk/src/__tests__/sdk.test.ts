import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { PgApiError, PgClient } from "../index"

type Call = { url: string; init: { method?: string; headers?: unknown; body?: string } }

function mockFetch(handler: (url: string, init: Call["init"]) => { status: number; body: unknown }) {
  const calls: Call[] = []
  const f = (async (url: unknown, init: unknown) => {
    const call = { url: String(url), init: init as Call["init"] }
    calls.push(call)
    const { status, body } = handler(call.url, call.init)
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as Response
  }) as typeof fetch
  return { f, calls }
}

describe("PgClient", () => {
  it("requires an apiKey", () => {
    assert.throws(() => new PgClient({ apiKey: "" }), /apiKey/)
  })

  it("transactions.create posts with Bearer auth and unwraps the envelope", async () => {
    const { f, calls } = mockFetch(() => ({
      status: 201,
      body: { data: { id: "tx_1", status: "pending", amount: 25 } },
    }))
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    const tx = await pg.transactions.create({
      amount: 25,
      currency: "USD",
      customerEmail: "a@b.dev",
      paymentMethod: "card",
    })
    assert.equal(tx.id, "tx_1")
    const call = calls[0]!
    assert.equal(call.url, "http://localhost:3001/api/transactions")
    assert.equal(call.init.method, "POST")
    assert.equal(
      (call.init.headers as Record<string, string>).authorization,
      "Bearer pg_live_test",
    )
    assert.deepEqual(JSON.parse(call.init.body!), {
      amount: 25,
      currency: "USD",
      customerEmail: "a@b.dev",
      paymentMethod: "card",
    })
  })

  it("checkout.sessions.create posts the amount/customer to /api/checkout/sessions and returns the url with the session id", async () => {
    const { f, calls } = mockFetch((url) => {
      assert.equal(url, "http://localhost:3001/api/checkout/sessions")
      return {
        status: 201,
        body: {
          data: {
            id: "cs_123",
            transactionId: "tx_1",
            createdAt: "2026-01-01",
            expiresAt: "2026-01-02",
          },
        },
      }
    })
    const pg = new PgClient({
      apiKey: "pg_live_test",
      fetch: f,
      checkoutUrl: "https://pay.example.com/",
    })
    const session = await pg.checkout.sessions.create({
      amount: 25,
      currency: "USD",
      customerEmail: "a@b.dev",
      description: "Order #1042",
    })
    assert.equal(session.id, "cs_123")
    assert.notEqual(session.id, session.transactionId)
    assert.equal(session.url, "https://pay.example.com/pay/cs_123")
    const call = calls[0]!
    assert.equal(call.init.method, "POST")
    assert.deepEqual(JSON.parse(call.init.body!), {
      amount: 25,
      currency: "USD",
      customerEmail: "a@b.dev",
      description: "Order #1042",
    })
  })

  it("defaults the pay url to localhost:3003", async () => {
    const { f } = mockFetch(() => ({
      status: 201,
      body: { data: { id: "cs_9", transactionId: "tx_9", createdAt: "", expiresAt: "" } },
    }))
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    const session = await pg.checkout.sessions.create({
      amount: 1,
      customerEmail: "a@b.dev",
    })
    assert.equal(session.url, "http://localhost:3003/pay/cs_9")
  })

  it("checkout.sessions.get reads the public payload", async () => {
    const { f, calls } = mockFetch(() => ({
      status: 200,
      body: { data: { id: "cs_1", status: "succeeded", amount: 10 } },
    }))
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    const pub = await pg.checkout.sessions.get("cs_1")
    assert.equal(pub.status, "succeeded")
    assert.equal(calls[0]!.url, "http://localhost:3001/api/checkout/cs_1")
    assert.equal(calls[0]!.init.method, "GET")
  })

  it("transactions.stats / customers.list / webhooks.test hit the right endpoints", async () => {
    const { f, calls } = mockFetch((url) => {
      if (url.endsWith("/api/transactions/stats")) {
        return { status: 200, body: { data: { byStatus: { pending: { count: 2, volume: { USD: 30 } } }, series: [] } } }
      }
      if (url.endsWith("/api/customers")) {
        return { status: 200, body: { data: [{ email: "a@b.dev", count: 1 }] } }
      }
      if (url.endsWith("/api/webhooks/wh_1/test")) {
        return { status: 200, body: { data: { ok: true } } }
      }
      throw new Error(`unexpected url ${url}`)
    })
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    const stats = await pg.transactions.stats()
    assert.equal(stats.byStatus.pending?.count, 2)
    const customers = await pg.customers.list()
    assert.equal(customers[0]?.email, "a@b.dev")
    const test = await pg.webhooks.test("wh_1")
    assert.equal(test.ok, true)
    assert.deepEqual(
      calls.map((c) => `${c.init.method} ${c.url}`),
      [
        "GET http://localhost:3001/api/transactions/stats",
        "GET http://localhost:3001/api/customers",
        "POST http://localhost:3001/api/webhooks/wh_1/test",
      ],
    )
  })

  it("webhooks.create sends orgId only when provided (it is optional now)", async () => {
    const { f, calls } = mockFetch(() => ({
      status: 201,
      body: { data: { id: "wh_1", secret: "whsec_x" } },
    }))
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    await pg.webhooks.create({ url: "https://x.com/h", events: ["*"] })
    assert.deepEqual(JSON.parse(calls[0]!.init.body!), { url: "https://x.com/h", events: ["*"] })
  })

  it("passes successUrl/cancelUrl through on checkout session create and can redeliver", async () => {
    const { f, calls } = mockFetch((url) => {
      if (url.endsWith("/api/checkout/sessions")) {
        return { status: 201, body: { data: { id: "cs_9", transactionId: "tx_9" } } }
      }
      if (url.endsWith("/api/webhooks/deliveries/dl_1/redeliver")) {
        return { status: 200, body: { data: { ok: true } } }
      }
      throw new Error(`unexpected url ${url}`)
    })
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    await pg.checkout.sessions.create({
      amount: 10,
      customerEmail: "a@b.dev",
      successUrl: "https://m.example.com/ok",
      cancelUrl: "https://m.example.com/cancel",
    })
    assert.deepEqual(JSON.parse(calls[0]!.init.body!), {
      amount: 10,
      customerEmail: "a@b.dev",
      successUrl: "https://m.example.com/ok",
      cancelUrl: "https://m.example.com/cancel",
    })
    const rd = await pg.webhooks.redeliver("dl_1")
    assert.equal(rd.ok, true)
    assert.equal(calls[1]!.init.method, "POST")
  })

  it("refund passes a partial amount in the body (empty body = full refund)", async () => {
    const { f, calls } = mockFetch(() => ({ status: 200, body: { data: { id: "tx_1", status: "succeeded" } } }))
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    await pg.transactions.refund("tx_1", { amount: 4 })
    assert.equal(calls[0]!.url, "http://localhost:3001/api/transactions/tx_1/refund")
    assert.deepEqual(JSON.parse(calls[0]!.init.body!), { amount: 4 })
    await pg.transactions.refund("tx_1")
    assert.deepEqual(JSON.parse(calls[1]!.init.body!), {})
  })

  it("throws PgApiError with status and body on non-2xx", async () => {
    const { f } = mockFetch(() => ({
      status: 402,
      body: { error: "Your card was declined" },
    }))
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    await assert.rejects(
      pg.transactions.list(),
      (err: unknown) => {
        assert.ok(err instanceof PgApiError)
        assert.equal(err.status, 402)
        assert.equal((err.data as { error: string }).error, "Your card was declined")
        assert.equal(err.message, "Your card was declined")
        return true
      },
    )
  })
})

describe("PgClient aux resources (capture/void/disputes/paymentMethods/balance/payouts)", () => {
  it("transactions.capture / void hit the right endpoints", async () => {
    const { f, calls } = mockFetch(() => ({ status: 200, body: { data: { id: "tx_1", status: "succeeded" } } }))
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    await pg.transactions.capture("tx_1")
    await pg.transactions.void("tx_1")
    assert.equal(calls[0]!.url, "http://localhost:3001/api/transactions/tx_1/capture")
    assert.equal(calls[0]!.init.method, "POST")
    assert.equal(calls[1]!.url, "http://localhost:3001/api/transactions/tx_1/void")
  })

  it("disputes list/create/update", async () => {
    const { f, calls } = mockFetch((url) => {
      if (url.includes("/api/disputes?")) return { status: 200, body: { data: [{ id: "d_1" }] } }
      return { status: 201, body: { data: { id: "d_1", status: "open" } } }
    })
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    const list = await pg.disputes.list("org_1")
    assert.equal(list[0]!.id, "d_1")
    assert.ok(calls[0]!.url.includes("/api/disputes?orgId=org_1"))
    await pg.disputes.create({ orgId: "org_1", transactionId: "tx_1", reason: "fraudulent" })
    assert.equal(calls[1]!.init.method, "POST")
    assert.deepEqual(JSON.parse(calls[1]!.init.body!), {
      orgId: "org_1",
      transactionId: "tx_1",
      reason: "fraudulent",
    })
    await pg.disputes.update("d_1", "won")
    assert.equal(calls[2]!.url, "http://localhost:3001/api/disputes/d_1")
    assert.equal(calls[2]!.init.method, "PATCH")
  })

  it("paymentMethods list/create/delete (email query encoded)", async () => {
    const { f, calls } = mockFetch(() => ({ status: 200, body: { data: [{ id: "pm_1", last4: "4242" }] } }))
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    await pg.paymentMethods.list("org_1", "a b@test.dev")
    assert.ok(calls[0]!.url.includes("email=a%20b%40test.dev"))
    await pg.paymentMethods.create({ orgId: "org_1", transactionId: "tx_1" })
    assert.equal(calls[1]!.init.method, "POST")
    await pg.paymentMethods.delete("pm_1")
    assert.equal(calls[2]!.init.method, "DELETE")
    assert.ok(calls[2]!.url.endsWith("/api/payment-methods/pm_1"))
  })

  it("balance.get and payouts list/create", async () => {
    const { f, calls } = mockFetch((url) => {
      if (url.includes("/api/balance")) return { status: 200, body: { data: { orgId: "org_1", currencies: { USD: { available: 42.5, pending: 10 } } } } }
      if (url.includes("/api/payouts?")) return { status: 200, body: { data: [{ id: "po_1" }] } }
      return {
        status: 201,
        body: {
          data: {
            payout: { id: "po_2", status: "pending", providerReference: "po_abc" },
            approval: { id: "ap_1", status: "pending", kind: "payout" },
          },
        },
      }
    })
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    const bal = await pg.balance.get("org_1")
    assert.equal(bal.currencies.USD!.available, 42.5)
    const list = await pg.payouts.list("org_1")
    assert.equal(list[0]!.id, "po_1")
    const req = await pg.payouts.create({ orgId: "org_1", amount: 10, currency: "usd" })
    assert.equal(req.payout.providerReference, "po_abc")
    assert.equal(req.approval.status, "pending")
    assert.deepEqual(JSON.parse(calls[2]!.init.body!), { orgId: "org_1", amount: 10, currency: "usd" })
  })

  it("checkout.sessions.create forwards capture mode", async () => {
    const { f, calls } = mockFetch(() => ({
      status: 201,
      body: { data: { id: "cs_1", transactionId: "tx_1", createdAt: "", expiresAt: "" } },
    }))
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f, checkoutUrl: "https://pay.acme.test" })
    const session = await pg.checkout.sessions.create({
      amount: 10,
      customerEmail: "a@b.dev",
      capture: "manual",
    })
    assert.equal(session.url, "https://pay.acme.test/pay/cs_1")
    assert.deepEqual(JSON.parse(calls[0]!.init.body!), {
      amount: 10,
      customerEmail: "a@b.dev",
      capture: "manual",
    })
  })

  it("PgApiError carries status on 409 (insufficient balance)", async () => {
    const { f } = mockFetch(() => ({ status: 409, body: { error: "Insufficient balance: 5.00 USD available" } }))
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    await assert.rejects(
      () => pg.payouts.create({ orgId: "org_1", amount: 999 }),
      (err: unknown) => err instanceof PgApiError && err.status === 409 && /Insufficient/.test(err.message),
    )
  })
})

describe("PgClient approvals (two-person rule)", () => {
  it("approvals.list / approve / reject hit the right endpoints", async () => {
    const { f, calls } = mockFetch((url) => {
      if (url.includes("/api/approvals?")) {
        return { status: 200, body: { data: [{ id: "ap_1", status: "pending", kind: "refund" }] } }
      }
      if (url.endsWith("/approve")) {
        return { status: 200, body: { data: { approval: { id: "ap_1", status: "approved" } } } }
      }
      return { status: 200, body: { data: { id: "ap_1", status: "rejected" } } }
    })
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    const list = await pg.approvals.list("org_1", "pending")
    assert.ok(calls[0]!.url.includes("/api/approvals?orgId=org_1&status=pending"))
    assert.equal(list[0]!.kind, "refund")
    const ap = await pg.approvals.approve("ap_1")
    assert.equal(calls[1]!.init.method, "POST")
    assert.equal(ap.approval.status, "approved")
    const rej = await pg.approvals.reject("ap_1")
    assert.equal(rej.status, "rejected")
    assert.ok(calls[2]!.url.endsWith("/api/approvals/ap_1/reject"))
  })

  it("transactions.refund returns the pending approval (202 envelope)", async () => {
    const { f, calls } = mockFetch(() => ({
      status: 202,
      body: {
        data: {
          approval: { id: "ap_9", status: "pending", kind: "refund", amount: 5 },
          transaction: { id: "tx_1", status: "succeeded" },
        },
      },
    }))
    const pg = new PgClient({ apiKey: "pg_live_test", fetch: f })
    const req = await pg.transactions.refund("tx_1", { amount: 5 })
    assert.equal(req.approval.status, "pending")
    assert.equal(req.transaction.status, "succeeded") // not refunded until approved
    assert.equal(calls[0]!.init.method, "POST")
    assert.ok(calls[0]!.url.endsWith("/api/transactions/tx_1/refund"))
  })
})
