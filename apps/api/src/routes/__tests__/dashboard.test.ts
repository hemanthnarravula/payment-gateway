import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"

import { createSession, hashPassword, hashToken, sessions } from "@workspace/auth"
import { eq, inArray } from "drizzle-orm"

import app from "../../app"
import { client, db } from "../../db"
import { users, webhookDeliveries, webhookEndpoints } from "../../db/schema"
import { setWebhookFetch } from "../../lib/webhooks"
import { cleanupOrg, makeOrgWithKey } from "./helpers"

const json = { "content-type": "application/json" }

let ctx: Awaited<ReturnType<typeof makeOrgWithKey>>
let other: Awaited<ReturnType<typeof makeOrgWithKey>>
let cookie: Record<string, string>

before(async () => {
  ctx = await makeOrgWithKey()
  other = await makeOrgWithKey()
  const token = await createSession(db, ctx.user.id)
  cookie = { cookie: `session=${token}` }
})

after(async () => {
  // scope cleanup to our orgs — other test files share this database and run concurrently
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

async function createTx(headers: Record<string, string>, extra: Record<string, unknown> = {}) {
  const res = await app.request("/api/transactions", {
    method: "POST",
    headers: { ...headers, ...json },
    body: JSON.stringify({
      amount: 10,
      currency: "USD",
      customerEmail: "buyer@test.dev",
      paymentMethod: "card",
      ...extra,
    }),
  })
  assert.equal(res.status, 201)
  return ((await res.json()) as { data: { id: string; status: string } }).data
}

describe("dashboard endpoints", () => {
  it("GET /api/transactions/stats aggregates by status and is org-scoped", async () => {
    await createTx(cookie, { amount: 10, customerEmail: "a@test.dev" })
    await createTx(cookie, { amount: 20, currency: "EUR", customerEmail: "b@test.dev" })
    await createTx(other.auth, { amount: 99, customerEmail: "x@other.dev" })

    const res = await app.request("/api/transactions/stats", { headers: cookie })
    assert.equal(res.status, 200)
    const body = (await res.json()) as {
      data: { byStatus: Record<string, { count: number; volume: Record<string, number> }>; series: unknown[] }
    }
    assert.equal(body.data.byStatus.pending?.count, 2)
    assert.equal(body.data.byStatus.pending?.volume.USD, 10)
    assert.equal(body.data.byStatus.pending?.volume.EUR, 20)
    // other org's transaction must not leak in
    assert.ok(!JSON.stringify(body.data).includes("99"))
    assert.ok(Array.isArray(body.data.series))
  })

  it("GET /api/customers groups by email with counts and succeeded volume", async () => {
    await createTx(cookie, { customerEmail: "repeat@test.dev", amount: 5 })
    await createTx(cookie, { customerEmail: "repeat@test.dev", amount: 7 })

    const res = await app.request("/api/customers", { headers: cookie })
    assert.equal(res.status, 200)
    const body = (await res.json()) as {
      data: { email: string; count: number; succeededCount: number; succeededVolume: Record<string, number> }[]
    }
    const row = body.data.find((r) => r.email === "repeat@test.dev")
    assert.ok(row)
    assert.equal(row.count, 2)
    assert.equal(row.succeededCount, 0) // created as pending
    // API key of another org sees none of these
    const foreign = await app.request("/api/customers", { headers: other.auth })
    const foreignBody = (await foreign.json()) as { data: { email: string }[] }
    assert.ok(!foreignBody.data.some((r) => r.email === "repeat@test.dev"))
  })

  it("webhook test: 404 unknown, 403 foreign org, fires webhook.test to the endpoint", async () => {
    const created = await app.request("/api/webhooks", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, url: "https://example.com/t", events: ["*"] }),
    })
    assert.equal(created.status, 201)
    const endpoint = ((await created.json()) as { data: { id: string } }).data

    const foreign = await app.request(`/api/webhooks/${endpoint.id}/test`, {
      method: "POST",
      headers: other.auth,
    })
    assert.equal(foreign.status, 403)

    const missing = await app.request("/api/webhooks/00000000-0000-0000-0000-000000000000/test", {
      method: "POST",
      headers: cookie,
    })
    assert.equal(missing.status, 404)

    const calls: { url: string; headers: Record<string, string> }[] = []
    setWebhookFetch(async (url, init) => {
      calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> })
      return new Response("ok", { status: 200 })
    })
    try {
      const res = await app.request(`/api/webhooks/${endpoint.id}/test`, {
        method: "POST",
        headers: cookie,
      })
      assert.equal(res.status, 200)
      await new Promise((r) => setTimeout(r, 1500))
      assert.equal(calls.length, 1)
      assert.equal(calls[0]?.headers["x-pg-event"], "webhook.test")
      assert.match(calls[0]?.headers["x-pg-signature"] ?? "", /^t=\d+,v1=[0-9a-f]{64}$/)

      const deliveries = await app.request(
        `/api/webhooks/deliveries?orgId=${ctx.org.id}`,
        { headers: cookie },
      )
      const dBody = (await deliveries.json()) as { data: { eventType: string; status: string }[] }
      assert.ok(dBody.data.some((d) => d.eventType === "webhook.test" && d.status === "success"))
    } finally {
      setWebhookFetch(null)
    }
  })

  it("auth sessions: list marks current, revoke deletes, password change verifies", async () => {
    // list sessions — current one flagged
    const list = await app.request("/api/auth/sessions", { headers: cookie })
    assert.equal(list.status, 200)
    const listBody = (await list.json()) as {
      data: { id: string; current: boolean; tokenHash?: string }[]
    }
    assert.ok(listBody.data.length >= 1)
    assert.equal(listBody.data.filter((s) => s.current).length, 1)
    assert.ok(!JSON.stringify(listBody).includes("tokenHash"))

    // second session for the same user, then revoke it
    const token2 = await createSession(db, ctx.user.id)
    const [row2] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, hashToken(token2)))
    const revoke = await app.request(`/api/auth/sessions/${row2!.id}`, {
      method: "DELETE",
      headers: cookie,
    })
    assert.equal(revoke.status, 200)
    const gone = await app.request("/api/auth/sessions", { headers: { cookie: `session=${token2}` } })
    assert.equal(gone.status, 401)

    // revoking someone else's session → 404
    const otherToken = await createSession(db, other.user.id)
    const [otherRow] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, hashToken(otherToken)))
    const foreignRevoke = await app.request(`/api/auth/sessions/${otherRow!.id}`, {
      method: "DELETE",
      headers: cookie,
    })
    assert.equal(foreignRevoke.status, 404)
    await db.delete(sessions).where(eq(sessions.userId, other.user.id))

    // password change: wrong current → 401, right → 200, old login fails / new works
    const bad = await app.request("/api/auth/password/change", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({ currentPassword: "wrong-wrong", newPassword: "newpassword1" }),
    })
    assert.equal(bad.status, 401)
    const ok = await app.request("/api/auth/password/change", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({ currentPassword: "pw", newPassword: "newpassword1" }),
    })
    assert.equal(ok.status, 200)
    const loginOld = await app.request("/api/auth/login", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ email: ctx.user.email, password: "pw" }),
    })
    assert.equal(loginOld.status, 401)
    const loginNew = await app.request("/api/auth/login", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ email: ctx.user.email, password: "newpassword1" }),
    })
    assert.equal(loginNew.status, 200)
    // restore original password for cleanup
    await db
      .update(users)
      .set({ passwordHash: hashPassword("pw") })
      .where(eq(users.id, ctx.user.id))
  })
})
