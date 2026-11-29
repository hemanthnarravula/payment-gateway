import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"

import { eq } from "drizzle-orm"

import app from "../../app"
import { resetRateLimits } from "../../lib/rate-limit"
import { client, db } from "../../db"
import { checkoutSessions } from "../../db/schema"
import { cleanupOrg, makeOrgWithKey } from "./helpers"

const CARD_OK = {
  name: "Test Buyer",
  number: "4242424242424242",
  expMonth: 12,
  expYear: 2030,
  cvc: "123",
}
const CARD_DECLINE = { ...CARD_OK, number: "4000000000000002" }

let ctx: Awaited<ReturnType<typeof makeOrgWithKey>>

before(async () => {
  resetRateLimits()
  ctx = await makeOrgWithKey()
})

after(async () => {
  await cleanupOrg(ctx.org.id, ctx.user.id)
  await client.end()
})

const json = { "content-type": "application/json" }

async function createTx(extra: Record<string, unknown> = {}) {
  const res = await app.request("/api/transactions", {
    method: "POST",
    headers: { ...ctx.auth, ...json },
    body: JSON.stringify({
      amount: 10,
      currency: "USD",
      customerEmail: "c@test.dev",
      paymentMethod: "card",
      ...extra,
    }),
  })
  assert.equal(res.status, 201)
  const body = (await res.json()) as { data: { id: string } }
  return body.data
}

async function createSession(txId: string) {
  const res = await app.request(`/api/transactions/${txId}/checkout`, {
    method: "POST",
    headers: ctx.auth,
  })
  assert.equal(res.status, 201)
  return ((await res.json()) as { data: { id: string; transactionId: string; url: string } })
    .data
}

describe("checkout sessions", () => {
  it("GET /sessions lists the org's sessions with pay urls (auth required)", async () => {
    const anon = await app.request("/api/checkout/sessions")
    assert.equal(anon.status, 401)

    const tx = await createTx()
    const session = await createSession(tx.id)
    const res = await app.request("/api/checkout/sessions", { headers: ctx.auth })
    assert.equal(res.status, 200)
    const { data } = (await res.json()) as {
      data: { id: string; url: string; transactionId: string; status: string }[]
    }
    const mine = data.find((s) => s.id === session.id)
    assert.ok(mine, "session listed")
    assert.ok(mine.url.includes(`/pay/${session.id}`))
    assert.equal(mine.transactionId, tx.id)
    assert.equal(mine.status, "pending")
  })

  it("Stripe-style create: POST /api/checkout/sessions requires auth", async () => {
    const res = await app.request("/api/checkout/sessions", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ amount: 10, customerEmail: "c@test.dev" }),
    })
    assert.equal(res.status, 401)
  })

  it("Stripe-style create: validates input (400) and creates tx + session in one call", async () => {
    const bad = await app.request("/api/checkout/sessions", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({ amount: -5, customerEmail: "nope" }),
    })
    assert.equal(bad.status, 400)

    const res = await app.request("/api/checkout/sessions", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({
        amount: 42.5,
        currency: "usd",
        customerEmail: "buyer@test.dev",
        description: "Order #9",
      }),
    })
    assert.equal(res.status, 201)
    const body = (await res.json()) as {
      data: { id: string; transactionId: string; url: string; status: string; amount: number; currency: string }
    }
    assert.notEqual(body.data.id, body.data.transactionId)
    assert.ok(body.data.url.includes(`/pay/${body.data.id}`))
    assert.equal(body.data.status, "pending")
    assert.equal(body.data.amount, 42.5)
    assert.equal(body.data.currency, "USD")

    // the transaction exists and is org-scoped, payable via the session
    const tx = await app.request(`/api/transactions/${body.data.transactionId}`, {
      headers: ctx.auth,
    })
    assert.equal(tx.status, 200)
    const pub = await app.request(`/api/checkout/${body.data.id}`)
    assert.equal(pub.status, 200)
    const pubBody = (await pub.json()) as { data: { amount: number; customerEmail: string } }
    assert.equal(pubBody.data.amount, 42.5)
    assert.equal(pubBody.data.customerEmail, "buyer@test.dev")
  })

  it("requires auth to create", async () => {
    const tx = await createTx()
    const res = await app.request(`/api/transactions/${tx.id}/checkout`, {
      method: "POST",
    })
    assert.equal(res.status, 401)
  })

  it("creates a session whose id differs from the transaction id and appears in the url", async () => {
    const tx = await createTx()
    const session = await createSession(tx.id)
    assert.notEqual(session.id, tx.id)
    assert.equal(session.transactionId, tx.id)
    assert.ok(session.url.includes(`/pay/${session.id}`), `url contains session id: ${session.url}`)
    // short public id: cs_ + base64url, ≤ 15 chars
    assert.match(session.id, /^cs_[A-Za-z0-9_-]{11}$/)
    assert.ok(session.id.length <= 15, `short id: ${session.id}`)
  })

  it("serves the public payload by session id; the raw transaction id is not a checkout id", async () => {
    const tx = await createTx({ amount: 42.5 })
    const session = await createSession(tx.id)

    const ok = await app.request(`/api/checkout/${session.id}`)
    assert.equal(ok.status, 200)
    const payload = (await ok.json()) as { data: { id: string; transactionId: string; amount: number; status: string } }
    assert.equal(payload.data.id, session.id)
    assert.equal(payload.data.transactionId, tx.id)
    assert.equal(payload.data.amount, 42.5)
    assert.equal(payload.data.status, "pending")

    const byTxId = await app.request(`/api/checkout/${tx.id}`)
    assert.equal(byTxId.status, 404)

    const unknown = await app.request(`/api/checkout/${crypto.randomUUID()}`)
    assert.equal(unknown.status, 404)
  })
})

describe("pay", () => {
  it("rejects a bad Luhn number with 402", async () => {
    const tx = await createTx()
    const session = await createSession(tx.id)
    const res = await app.request(`/api/checkout/${session.id}/pay`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ card: { ...CARD_OK, number: "4242424242424241" } }),
    })
    assert.equal(res.status, 402)
  })

  it("rejects an expired card with 402", async () => {
    const tx = await createTx()
    const session = await createSession(tx.id)
    const res = await app.request(`/api/checkout/${session.id}/pay`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ card: { ...CARD_OK, expMonth: 1, expYear: 2020 } }),
    })
    assert.equal(res.status, 402)
    const body = (await res.json()) as { error: string }
    assert.match(body.error, /expired/i)
  })

  it("declines the test decline card with 402 and marks the transaction failed", async () => {
    const tx = await createTx()
    const session = await createSession(tx.id)
    const res = await app.request(`/api/checkout/${session.id}/pay`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ card: CARD_DECLINE }),
    })
    assert.equal(res.status, 402)
    const body = (await res.json()) as { data: { status: string } }
    assert.equal(body.data.status, "failed")

    const pub = await app.request(`/api/checkout/${session.id}`)
    const payload = (await pub.json()) as { data: { status: string } }
    assert.equal(payload.data.status, "failed")
  })

  it("succeeds with 4242…, stores ch_ reference + card metadata, and re-pay is 409", async () => {
    const tx = await createTx({ amount: 25 })
    const session = await createSession(tx.id)
    const res = await app.request(`/api/checkout/${session.id}/pay`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ card: CARD_OK }),
    })
    assert.equal(res.status, 200)
    const body = (await res.json()) as {
      data: { status: string; providerReference: string; metadata: { card: { brand: string; last4: string } } }
    }
    assert.equal(body.data.status, "succeeded")
    assert.match(body.data.providerReference, /^ch_[0-9a-f]{24}$/)
    assert.deepEqual(body.data.metadata.card, { brand: "visa", last4: "4242", name: "Test Buyer" })

    const again = await app.request(`/api/checkout/${session.id}/pay`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ card: CARD_OK }),
    })
    assert.equal(again.status, 409)
  })

  it("returns 409 for a non-card transaction", async () => {
    const tx = await createTx({ paymentMethod: "paypal" })
    const session = await createSession(tx.id)
    const res = await app.request(`/api/checkout/${session.id}/pay`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ card: CARD_OK }),
    })
    assert.equal(res.status, 409)
  })

  it("returns 410 for an expired session (GET and pay)", async () => {
    const tx = await createTx()
    const [session] = await db
      .insert(checkoutSessions)
      .values({ transactionId: tx.id, expiresAt: new Date(Date.now() - 1000) })
      .returning()
    assert.ok(session)
    const get = await app.request(`/api/checkout/${session.id}`)
    assert.equal(get.status, 410)
    const pay = await app.request(`/api/checkout/${session.id}/pay`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ card: CARD_OK }),
    })
    assert.equal(pay.status, 410)
  })

  it("validates the payload shape (400 on missing fields)", async () => {
    const tx = await createTx()
    const session = await createSession(tx.id)
    const res = await app.request(`/api/checkout/${session.id}/pay`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ card: { name: "x" } }),
    })
    assert.equal(res.status, 400)
  })
})
