import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"

import { eq } from "drizzle-orm"
import { createHmac } from "node:crypto"

import { createSession, hashPassword, memberships, sessions, users } from "@workspace/auth"

import app from "../../app"
import { resetRateLimits } from "../../lib/rate-limit"
import { client, db } from "../../db"
import { webhookDeliveries, webhookEndpoints } from "../../db/schema"
import { signPayload, setWebhookFetch } from "../../lib/webhooks"
import { cleanupOrg, makeOrgWithKey } from "./helpers"

const json = { "content-type": "application/json" }
const CARD_OK = { name: "T", number: "4242424242424242", expMonth: 12, expYear: 2030, cvc: "123" }

let ctx: Awaited<ReturnType<typeof makeOrgWithKey>>
let other: Awaited<ReturnType<typeof makeOrgWithKey>>
let cookie: Record<string, string>

before(async () => {
  resetRateLimits()
  ctx = await makeOrgWithKey()
  other = await makeOrgWithKey()
  const token = await createSession(db, ctx.user.id)
  cookie = { cookie: `session=${token}` }
})

after(async () => {
  setWebhookFetch(null)
  await db.delete(sessions).where(eq(sessions.userId, ctx.user.id))
  await cleanupOrg(ctx.org.id, ctx.user.id)
  await cleanupOrg(other.org.id, other.user.id)
  await client.end()
})

async function makePaidTx(): Promise<{ txId: string; sessionId: string }> {
  const cs = await app.request("/api/checkout/sessions", {
    method: "POST",
    headers: { ...ctx.auth, ...json },
    body: JSON.stringify({ amount: 10, currency: "USD", customerEmail: "w@test.dev", paymentMethod: "card" }),
  })
  const { data: session } = (await cs.json()) as { data: { id: string; transactionId: string } }
  const pay = await app.request(`/api/checkout/${session.id}/pay`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ card: CARD_OK }),
  })
  assert.equal(pay.status, 200)
  return { txId: session.transactionId, sessionId: session.id }
}

describe("idempotency keys", () => {
  it("replays the stored response for a duplicate Idempotency-Key", async () => {
    const body = JSON.stringify({ amount: 11, currency: "USD", customerEmail: "i@test.dev" })
    const first = await app.request("/api/checkout/sessions", {
      method: "POST",
      headers: { ...ctx.auth, ...json, "idempotency-key": "key-1" },
      body,
    })
    assert.equal(first.status, 201)
    assert.equal(first.headers.get("idempotent-replayed"), "false")
    const firstBody = (await first.json()) as { data: { id: string } }

    const second = await app.request("/api/checkout/sessions", {
      method: "POST",
      headers: { ...ctx.auth, ...json, "idempotency-key": "key-1" },
      body,
    })
    assert.equal(second.status, 201)
    assert.equal(second.headers.get("idempotent-replayed"), "true")
    const secondBody = (await second.json()) as { data: { id: string } }
    assert.equal(secondBody.data.id, firstBody.data.id, "same session, no duplicate")

    const third = await app.request("/api/checkout/sessions", {
      method: "POST",
      headers: { ...ctx.auth, ...json, "idempotency-key": "key-2" },
      body,
    })
    const thirdBody = (await third.json()) as { data: { id: string } }
    assert.notEqual(thirdBody.data.id, firstBody.data.id, "different key → new session")
  })
})

describe("refunds (approval flow)", () => {
  // POST /refund only opens a pending approval; an owner/admin approves it via
  // POST /api/approvals/:id/approve, which executes the refund.
  async function requestRefund(txId: string, amount?: number, headers = ctx.auth) {
    return app.request(`/api/transactions/${txId}/refund`, {
      method: "POST",
      headers: { ...headers, ...json },
      body: JSON.stringify(amount !== undefined ? { amount } : {}),
    })
  }
  async function approve(approvalId: string, headers = cookie) {
    return app.request(`/api/approvals/${approvalId}/approve`, { method: "POST", headers })
  }

  it("partial refunds: request → approve; only flips to refunded when fully refunded", async () => {
    const { txId } = await makePaidTx() // amount 10
    const partial = await requestRefund(txId, 4)
    assert.equal(partial.status, 202)
    const pReq = (await partial.json()) as {
      data: { approval: { id: string; status: string; amount: number }; transaction: { status: string; metadata: { refundedAmount?: number } } }
    }
    assert.equal(pReq.data.approval.status, "pending")
    assert.equal(pReq.data.approval.amount, 4)
    assert.equal(pReq.data.transaction.status, "succeeded") // not refunded yet
    assert.equal(pReq.data.transaction.metadata.refundedAmount, undefined)

    const ap = await approve(pReq.data.approval.id)
    assert.equal(ap.status, 200)
    const apBody = (await ap.json()) as {
      data: { transaction: { status: string; metadata: { refundedAmount: number; refunds: { amount: number }[] } } }
    }
    assert.equal(apBody.data.transaction.status, "succeeded") // partial → stays succeeded
    assert.equal(apBody.data.transaction.metadata.refundedAmount, 4)
    assert.equal(apBody.data.transaction.metadata.refunds.length, 1)

    // over-refund → 409 at request time
    const over = await requestRefund(txId, 7)
    assert.equal(over.status, 409)

    // remaining 6 → approve → fully refunded
    const rest = await requestRefund(txId, 6)
    assert.equal(rest.status, 202)
    const restReq = (await rest.json()) as { data: { approval: { id: string } } }
    const ap2 = await approve(restReq.data.approval.id)
    const rBody = (await ap2.json()) as {
      data: { transaction: { status: string; metadata: { refundedAmount: number } } }
    }
    assert.equal(rBody.data.transaction.status, "refunded")
    assert.equal(rBody.data.transaction.metadata.refundedAmount, 10)

    // double refund request → 409 (nothing refundable left)
    const again = await requestRefund(txId)
    assert.equal(again.status, 409)
  })

  it("full refund via approval; pending tx and cross-org blocked at request time", async () => {
    const { txId } = await makePaidTx()
    const refund = await requestRefund(txId)
    assert.equal(refund.status, 202)
    const body = (await refund.json()) as {
      data: { approval: { id: string; status: string } }
    }
    assert.equal(body.data.approval.status, "pending")

    const ap = await approve(body.data.approval.id)
    assert.equal(ap.status, 200)
    const apBody = (await ap.json()) as {
      data: { approval: { status: string }; transaction: { status: string; metadata: { refundedAmount: number; refunds: { at: string }[] } } }
    }
    assert.equal(apBody.data.approval.status, "approved")
    assert.equal(apBody.data.transaction.status, "refunded")
    assert.ok(apBody.data.transaction.metadata.refunds[0]?.at)
    assert.equal(apBody.data.transaction.metadata.refundedAmount, 10)

    // approving again → 409
    const reApprove = await approve(body.data.approval.id)
    assert.equal(reApprove.status, 409)

    // pending tx cannot be refunded
    const created = await app.request("/api/transactions", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({ amount: 1, customerEmail: "p@t.dev", paymentMethod: "card" }),
    })
    const { data: tx } = (await created.json()) as { data: { id: string } }
    const pendingRefund = await requestRefund(tx.id)
    assert.equal(pendingRefund.status, 409)

    // cross-org → 404
    const cross = await requestRefund(txId, undefined, other.auth)
    assert.equal(cross.status, 404)
  })

  it("only owner/admin sessions can approve — API key and member get 403", async () => {
    const { txId } = await makePaidTx()
    const refund = await requestRefund(txId)
    const { data: req } = (await refund.json()) as { data: { approval: { id: string } } }

    // API key cannot decide
    const viaKey = await app.request(`/api/approvals/${req.approval.id}/approve`, {
      method: "POST",
      headers: ctx.auth,
    })
    assert.equal(viaKey.status, 403)

    // a member (not owner/admin) cannot decide either
    const memberUser = await db
      .insert(users)
      .values({
        email: `member-${Math.random().toString(36).slice(2, 8)}@test.dev`,
        name: "Member",
        passwordHash: hashPassword("pw"),
      })
      .returning()
    await db.insert(memberships).values({ orgId: ctx.org.id, userId: memberUser[0]!.id, role: "member" })
    const memberToken = await createSession(db, memberUser[0]!.id)
    const viaMember = await app.request(`/api/approvals/${req.approval.id}/approve`, {
      method: "POST",
      headers: { cookie: `session=${memberToken}` },
    })
    assert.equal(viaMember.status, 403)
    await db.delete(sessions).where(eq(sessions.userId, memberUser[0]!.id))
    await db.delete(memberships).where(eq(memberships.userId, memberUser[0]!.id))
    await db.delete(users).where(eq(users.id, memberUser[0]!.id))

    // owner approves fine
    const ok = await approve(req.approval.id)
    assert.equal(ok.status, 200)
  })
})

describe("webhooks", () => {
  it("CRUD: create returns the secret once, list never exposes it; API key scoped to own org", async () => {
    const created = await app.request("/api/webhooks", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({
        orgId: ctx.org.id,
        url: "https://example.com/hook",
        events: ["payment.succeeded", "payment.failed"],
      }),
    })
    assert.equal(created.status, 201)
    const createdBody = (await created.json()) as { data: { id: string; secret: string } }
    assert.match(createdBody.data.secret, /^whsec_/)

    const list = await app.request(`/api/webhooks?orgId=${ctx.org.id}`, { headers: cookie })
    const listBody = (await list.json()) as { data: { id: string }[] }
    assert.ok(listBody.data.some((w) => w.id === createdBody.data.id))
    assert.ok(!JSON.stringify(listBody).includes("whsec_"), "secret not in list")

    // API key of the same org can manage; other org cannot
    const viaKey = await app.request("/api/webhooks", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, url: "https://example.com/k", events: ["*"] }),
    })
    assert.equal(viaKey.status, 201)
    const foreign = await app.request("/api/webhooks", {
      method: "POST",
      headers: { ...other.auth, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, url: "https://x.com", events: ["*"] }),
    })
    assert.equal(foreign.status, 403)

    // member (session user of other org) reading ctx org → 403
    const otherToken = await createSession(db, other.user.id)
    const foreignRead = await app.request(`/api/webhooks?orgId=${ctx.org.id}`, {
      headers: { cookie: `session=${otherToken}` },
    })
    assert.equal(foreignRead.status, 403)
    await db.delete(sessions).where(eq(sessions.userId, other.user.id))
  })

  it("delivers signed events with retry and records deliveries", async () => {
    // create endpoint subscribed to all events
    const created = await app.request("/api/webhooks", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, url: "https://example.com/hook2", events: ["*"] }),
    })
    const { data: endpoint } = (await created.json()) as { data: { id: string; secret: string } }

    // mock fetch: fail twice per URL, then succeed
    const calls: { url: string; headers: Record<string, string>; body: string }[] = []
    const perUrl = new Map<string, number>()
    setWebhookFetch((async (url: unknown, init: unknown) => {
      const u = String(url)
      const call = {
        url: u,
        headers: (init as { headers: Record<string, string> }).headers,
        body: String((init as { body: string }).body),
      }
      calls.push(call)
      const n = (perUrl.get(u) ?? 0) + 1
      perUrl.set(u, n)
      return {
        ok: n >= 3,
        status: n >= 3 ? 200 : 500,
        text: async () => "",
      } as Response
    }) as typeof fetch)

    await makePaidTx() // fires payment.succeeded (async)
    await new Promise((r) => setTimeout(r, 4000))

    assert.ok(calls.length >= 3, `retried: ${calls.length} attempts`)
    const first = calls.find((c) => c.url === "https://example.com/hook2")!
    assert.ok(first, "delivered to hook2")
    assert.equal(first.headers["x-pg-event"], "payment.succeeded")
    assert.ok(first.headers["x-pg-signature"]!.startsWith("t="))
    // verify HMAC signature
    const [, v1] = first.headers["x-pg-signature"]!.split(",v1=")
    const t = first.headers["x-pg-signature"]!.split(",")[0]!.slice(2)
    const expected = createHmac("sha256", endpoint.secret).update(`${t}.${first.body}`, "utf8").digest("hex")
    assert.equal(v1, expected, "signature valid")
    const event = JSON.parse(first.body) as { id: string; type: string; data: { object: { status: string } } }
    assert.equal(event.type, "payment.succeeded")
    assert.equal(event.data.object.status, "succeeded")

    const rows = await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.endpointId, endpoint.id))
    assert.ok(rows.length >= 1)
    const delivery = rows[0]!
    assert.equal(delivery.status, "success")
    assert.ok(delivery.attempts >= 3)
    assert.equal(delivery.eventType, "payment.succeeded")

    // deliveries list endpoint
    const list = await app.request(`/api/webhooks/deliveries?orgId=${ctx.org.id}`, {
      headers: cookie,
    })
    assert.equal(list.status, 200)
    const listBody = (await list.json()) as { data: { eventType: string }[] }
    assert.ok(listBody.data.some((d) => d.eventType === "payment.succeeded"))
  })

  it("signPayload format", () => {
    const sig = signPayload("whsec_x", "payload")
    assert.match(sig, /^t=\d+,v1=[0-9a-f]{64}$/)
  })
})
