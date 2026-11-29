import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"

import { createSession, sessions } from "@workspace/auth"
import { and, eq, inArray } from "drizzle-orm"

import app from "../../app"
import { client, db } from "../../db"
import {
  auditLogs,
  transactions,
  webhookDeliveries,
  webhookEndpoints,
} from "../../db/schema"
import { resetRateLimits } from "../../lib/rate-limit"
import { setWebhookFetch } from "../../lib/webhooks"
import { cleanupOrg, makeOrgWithKey } from "./helpers"

const json = { "content-type": "application/json" }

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
  await db.delete(auditLogs).where(inArray(auditLogs.orgId, [ctx.org.id, other.org.id]))
  await db.delete(webhookDeliveries).where(
    inArray(
      webhookDeliveries.endpointId,
      db
        .select({ id: webhookEndpoints.id })
        .from(webhookEndpoints)
        .where(inArray(webhookEndpoints.orgId, [ctx.org.id, other.org.id])),
    ),
  )
  await db
    .delete(webhookEndpoints)
    .where(inArray(webhookEndpoints.orgId, [ctx.org.id, other.org.id]))
  await db.delete(sessions).where(eq(sessions.userId, ctx.user.id))
  await cleanupOrg(ctx.org.id, ctx.user.id)
  await cleanupOrg(other.org.id, other.user.id)
  await client.end()
})

async function makeSession(headers: Record<string, string>, extra: Record<string, unknown> = {}) {
  const res = await app.request("/api/checkout/sessions", {
    method: "POST",
    headers: { ...headers, ...json },
    body: JSON.stringify({
      amount: 12.5,
      currency: "USD",
      customerEmail: "feat@test.dev",
      paymentMethod: "card",
      ...extra,
    }),
  })
  assert.equal(res.status, 201)
  return ((await res.json()) as { data: { id: string; url: string; transactionId: string } }).data
}

const goodCard = { name: "T", number: "4242424242424242", expMonth: 12, expYear: 2030, cvc: "123" }

describe("rate limiting on pay", () => {
  it("returns 429 with Retry-After after 10 attempts on the same session+IP", async () => {
    resetRateLimits()
    const s = await makeSession(ctx.auth)
    let last = 0
    for (let i = 0; i < 10; i++) {
      const res = await app.request(`/api/checkout/${s.id}/pay`, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ card: { ...goodCard, number: "4000000000000002" } }),
      })
      last = res.status
    }
    assert.equal(last, 402) // attempts 1..10 processed (declined), not limited yet
    const res = await app.request(`/api/checkout/${s.id}/pay`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ card: goodCard }),
    })
    assert.equal(res.status, 429)
    assert.ok(Number(res.headers.get("retry-after")) >= 1)
    assert.equal(res.headers.get("x-ratelimit-limit"), "10")
  })
})

describe("checkout sessions list filters + cancel", () => {
  it("filters by status/q and paginates; cancel marks pending canceled, 409 when succeeded, 404 cross-org", async () => {
    const a = await makeSession(ctx.auth, { customerEmail: "alpha@test.dev" })
    await makeSession(ctx.auth, { customerEmail: "beta@test.dev" })
    await makeSession(other.auth, { customerEmail: "gamma@other.dev" })

    const all = await app.request("/api/checkout/sessions?limit=100", { headers: cookie })
    const allBody = (await all.json()) as { data: { customerEmail: string }[]; count: number }
    assert.ok(allBody.data.some((s) => s.customerEmail === "alpha@test.dev"))
    assert.ok(!allBody.data.some((s) => s.customerEmail === "gamma@other.dev"))

    const q = await app.request("/api/checkout/sessions?q=alpha", { headers: cookie })
    const qBody = (await q.json()) as { data: { customerEmail: string }[] }
    assert.ok(qBody.data.every((s) => s.customerEmail.includes("alpha")))

    const pending = await app.request("/api/checkout/sessions?status=pending", { headers: cookie })
    const pBody = (await pending.json()) as { data: { status: string }[] }
    assert.ok(pBody.data.length >= 1 && pBody.data.every((s) => s.status === "pending"))

    // cancel a pending one
    const cancel = await app.request(`/api/checkout/sessions/${a.id}/cancel`, {
      method: "POST",
      headers: cookie,
    })
    assert.equal(cancel.status, 200)
    const canceled = await app.request("/api/checkout/sessions?status=canceled", { headers: cookie })
    const cBody = (await canceled.json()) as { data: { id: string }[] }
    assert.ok(cBody.data.some((s) => s.id === a.id))

    // cancel again → 409 (no longer pending)
    const again = await app.request(`/api/checkout/sessions/${a.id}/cancel`, {
      method: "POST",
      headers: cookie,
    })
    assert.equal(again.status, 409)

    // cross-org → 404
    const foreign = await app.request(`/api/checkout/sessions/${a.id}/cancel`, {
      method: "POST",
      headers: other.auth,
    })
    assert.equal(foreign.status, 404)
  })
})

describe("success/cancel urls", () => {
  it("stores them, exposes on public GET, and returns redirectUrl after pay", async () => {
    const s = await makeSession(ctx.auth, {
      successUrl: "https://merchant.example.com/success",
      cancelUrl: "https://merchant.example.com/cancel",
    })
    const pub = await app.request(`/api/checkout/${s.id}`)
    const pubBody = (await pub.json()) as { data: { successUrl: string; cancelUrl: string } }
    assert.equal(pubBody.data.successUrl, "https://merchant.example.com/success")
    assert.equal(pubBody.data.cancelUrl, "https://merchant.example.com/cancel")

    const pay = await app.request(`/api/checkout/${s.id}/pay`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ card: goodCard }),
    })
    assert.equal(pay.status, 200)
    const payBody = (await pay.json()) as { data: { status: string; redirectUrl: string | null } }
    assert.equal(payBody.data.status, "succeeded")
    assert.equal(
      payBody.data.redirectUrl,
      `https://merchant.example.com/success?session_id=${s.id}`,
    )
  })
})

describe("CSV export", () => {
  it("GET /api/transactions?format=csv returns text/csv with header + rows", async () => {
    const res = await app.request("/api/transactions?format=csv&limit=100", { headers: cookie })
    assert.equal(res.status, 200)
    assert.match(res.headers.get("content-type") ?? "", /text\/csv/)
    assert.match(res.headers.get("content-disposition") ?? "", /transactions-.*\.csv/)
    const text = await res.text()
    const lines = text.trim().split("\n")
    assert.equal(lines[0], "id,created_at,status,amount,currency,payment_method,customer_email,description,provider_reference")
    assert.ok(lines.length >= 2)
  })
})

describe("webhook redeliver", () => {
  it("re-sends a failed delivery and records a new attempt", async () => {
    const created = await app.request("/api/webhooks", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, url: "https://example.com/r", events: ["*"] }),
    })
    const endpoint = ((await created.json()) as { data: { id: string } }).data

    let fail = true
    setWebhookFetch(async () => (fail ? new Response("boom", { status: 500 }) : new Response("ok", { status: 200 })))
    try {
      await app.request(`/api/webhooks/${endpoint.id}/test`, { method: "POST", headers: cookie })
      await new Promise((r) => setTimeout(r, 2600))
      const d1 = await app.request(`/api/webhooks/deliveries?orgId=${ctx.org.id}`, { headers: cookie })
      const d1Body = (await d1.json()) as { data: { id: string; status: string; eventType: string }[] }
      const failed = d1Body.data.find((d) => d.eventType === "webhook.test" && d.status === "failed")
      assert.ok(failed)

      fail = false
      const rd = await app.request(`/api/webhooks/deliveries/${failed!.id}/redeliver`, {
        method: "POST",
        headers: cookie,
      })
      assert.equal(rd.status, 200)
      await new Promise((r) => setTimeout(r, 800))
      const d2 = await app.request(`/api/webhooks/deliveries?orgId=${ctx.org.id}`, { headers: cookie })
      const d2Body = (await d2.json()) as { data: { status: string; eventType: string }[] }
      assert.ok(d2Body.data.some((d) => d.eventType === "webhook.test" && d.status === "success"))

      // foreign org → 403
      const foreign = await app.request(`/api/webhooks/deliveries/${failed!.id}/redeliver`, {
        method: "POST",
        headers: other.auth,
      })
      assert.equal(foreign.status, 403)
    } finally {
      setWebhookFetch(null)
    }
  })
})

describe("audit log", () => {
  it("records transaction.create and is readable org-scoped; login writes auth.login", async () => {
    await app.request("/api/transactions", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({
        amount: 5,
        currency: "USD",
        customerEmail: "audit@test.dev",
        paymentMethod: "card",
      }),
    })
    const res = await app.request(`/api/audit-logs?orgId=${ctx.org.id}`, { headers: cookie })
    assert.equal(res.status, 200)
    const body = (await res.json()) as {
      data: { action: string; actorEmail: string | null; resourceType: string | null }[]
    }
    const create = body.data.find((r) => r.action === "transaction.create")
    assert.ok(create)
    assert.equal(create.actorEmail, ctx.user.email)
    assert.equal(create.resourceType, "transaction")

    // login writes an audit row (orgId null)
    await app.request("/api/auth/login", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ email: ctx.user.email, password: "pw" }),
    })
    const [loginRow] = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "auth.login"), eq(auditLogs.actorEmail, ctx.user.email)))
      .orderBy(auditLogs.createdAt)
      .limit(1)
    assert.ok(loginRow)
    assert.equal(loginRow.actorEmail, ctx.user.email)

    // cross-org → 403
    const foreign = await app.request(`/api/audit-logs?orgId=${ctx.org.id}`, { headers: other.auth })
    assert.equal(foreign.status, 403)
  })
})

describe("API key scope enforcement", () => {
  it("a read-only key gets 403 on writes; a scoped key works; * wildcard works", async () => {
    const { createApiKey } = await import("@workspace/auth")
    const readOnly = await createApiKey(db, {
      orgId: ctx.org.id,
      createdBy: ctx.user.id,
      name: "read only",
      scopes: ["transactions:read"],
    })
    const readAuth = { authorization: `Bearer ${readOnly.raw}` }
    const list = await app.request("/api/transactions?limit=5", { headers: readAuth })
    assert.equal(list.status, 200)
    const write = await app.request("/api/transactions", {
      method: "POST",
      headers: { ...readAuth, ...json },
      body: JSON.stringify({ amount: 1, customerEmail: "s@t.dev", paymentMethod: "card" }),
    })
    assert.equal(write.status, 403)
    const wh = await app.request(`/api/webhooks?orgId=${ctx.org.id}`, { headers: readAuth })
    assert.equal(wh.status, 403) // needs webhooks:read

    const wildcard = await createApiKey(db, {
      orgId: ctx.org.id,
      createdBy: ctx.user.id,
      name: "all",
      scopes: ["*"],
    })
    const whAll = await app.request(`/api/webhooks?orgId=${ctx.org.id}`, {
      headers: { authorization: `Bearer ${wildcard.raw}` },
    })
    assert.equal(whAll.status, 200)
  })
})

describe("session expiry", () => {
  it("expired session → 410, tx marked expired, checkout.session.expired webhook fires; sweeper also works", async () => {
    const s = await makeSession(ctx.auth)
    // force expiry in the past
    const { checkoutSessions } = await import("../../db/schema")
    await db
      .update(checkoutSessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(checkoutSessions.id, s.id))

    const events: string[] = []
    setWebhookFetch(async (_url, init) => {
      events.push(String((init?.headers as Record<string, string>)?.["x-pg-event"]))
      return new Response("ok", { status: 200 })
    })
    // register an endpoint subscribed to expiry
    await app.request("/api/webhooks", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({
        orgId: ctx.org.id,
        url: "https://example.com/expiry",
        events: ["checkout.session.expired"],
      }),
    })
    try {
      const res = await app.request(`/api/checkout/${s.id}`)
      assert.equal(res.status, 410)
      const body = (await res.json()) as { cancelUrl: string | null }
      assert.ok("cancelUrl" in body)
      await new Promise((r) => setTimeout(r, 800))
      assert.ok(events.includes("checkout.session.expired"))

      const [tx] = await db
        .select()
        .from(transactions)
        .where(eq(transactions.id, s.transactionId))
      assert.equal(tx?.status, "expired")

      // sweeper on another stale session
      const s2 = await makeSession(ctx.auth)
      await db
        .update(checkoutSessions)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(checkoutSessions.id, s2.id))
      const { sweepExpiredSessions } = await import("../../lib/sweeper")
      const n = await sweepExpiredSessions()
      assert.ok(n >= 1)
      const [tx2] = await db
        .select()
        .from(transactions)
        .where(eq(transactions.id, s2.transactionId))
      assert.equal(tx2?.status, "expired")
    } finally {
      setWebhookFetch(null)
    }
  })
})

describe("webhook health + deliveries pagination", () => {
  it("counts consecutive failures and auto-disables after 5; deliveries paginate", async () => {
    const created = await app.request("/api/webhooks", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, url: "https://example.com/h", events: ["*"] }),
    })
    const endpoint = ((await created.json()) as { data: { id: string } }).data
    setWebhookFetch(async () => new Response("boom", { status: 500 }))
    try {
      for (let i = 0; i < 5; i++) {
        await app.request(`/api/webhooks/${endpoint.id}/test`, { method: "POST", headers: cookie })
        await new Promise((r) => setTimeout(r, 2200)) // 3 attempts w/ backoff
      }
      const list = await app.request(`/api/webhooks?orgId=${ctx.org.id}`, { headers: cookie })
      const lBody = (await list.json()) as {
        data: { id: string; active: boolean; consecutiveFailures: number }[]
      }
      const row = lBody.data.find((e) => e.id === endpoint.id)
      assert.ok(row)
      assert.equal(row.active, false) // auto-disabled
      assert.ok((row.consecutiveFailures ?? 0) >= 5)

      // pagination shape
      const dl = await app.request(`/api/webhooks/deliveries?orgId=${ctx.org.id}&limit=5&offset=0`, {
        headers: cookie,
      })
      const dBody = (await dl.json()) as { data: unknown[]; count: number; limit: number; offset: number }
      assert.equal(dBody.limit, 5)
      assert.equal(dBody.offset, 0)
      assert.ok(dBody.data.length <= 5)
      assert.ok(dBody.count >= dBody.data.length)
    } finally {
      setWebhookFetch(null)
    }
  })
})

describe("stats range", () => {
  it("GET /api/transactions/stats?days=7 returns a bounded series", async () => {
    const res = await app.request("/api/transactions/stats?days=7", { headers: cookie })
    assert.equal(res.status, 200)
    const body = (await res.json()) as { data: { series: { date: string }[] } }
    assert.ok(body.data.series.length <= 8)
    for (const d of body.data.series) {
      assert.ok(Date.parse(d.date) >= Date.now() - 8 * 24 * 3600 * 1000)
    }
  })
})

describe("openapi", () => {
  it("GET /api/openapi.json serves a valid spec with the core paths", async () => {
    const res = await app.request("/api/openapi.json")
    assert.equal(res.status, 200)
    const spec = (await res.json()) as { openapi: string; paths: Record<string, unknown> }
    assert.equal(spec.openapi, "3.1.0")
    for (const p of [
      "/api/transactions",
      "/api/transactions/{id}/refund",
      "/api/checkout/sessions",
      "/api/checkout/{id}/pay",
      "/api/webhooks",
      "/api/audit-logs",
      "/api/customers",
    ]) {
      assert.ok(spec.paths[p], `missing path ${p}`)
    }
  })
})
