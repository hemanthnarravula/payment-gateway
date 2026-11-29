import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"

import { eq } from "drizzle-orm"

import { createSession as createUserSession, hashPassword, memberships, sessions, users } from "@workspace/auth"

import app from "../../app"
import { client, db } from "../../db"
import { organizations } from "../../db/schema"
import { resetRateLimits } from "../../lib/rate-limit"
import { cleanupOrg, makeOrgWithKey } from "./helpers"

const CARD_OK = {
  name: "Test Buyer",
  number: "4242424242424242",
  expMonth: 12,
  expYear: 2030,
  cvc: "123",
}

const json = { "content-type": "application/json" }

let ctx: Awaited<ReturnType<typeof makeOrgWithKey>>

before(async () => {
  resetRateLimits()
  ctx = await makeOrgWithKey()
})

after(async () => {
  await cleanupOrg(ctx.org.id, ctx.user.id)
  await client.end()
})

async function createSession(
  extra: Record<string, unknown> = {},
): Promise<{ id: string; transactionId: string; url: string }> {
  const res = await app.request("/api/checkout/sessions", {
    method: "POST",
    headers: { ...ctx.auth, ...json },
    body: JSON.stringify({
      amount: 25,
      currency: "USD",
      customerEmail: "aux@test.dev",
      paymentMethod: "card",
      ...extra,
    }),
  })
  assert.equal(res.status, 201)
  return ((await res.json()) as { data: { id: string; transactionId: string; url: string } }).data
}

async function pay(sessionId: string, payload: unknown) {
  return app.request(`/api/checkout/${sessionId}/pay`, {
    method: "POST",
    headers: json,
    body: JSON.stringify(payload),
  })
}

async function getTx(id: string) {
  const res = await app.request(`/api/transactions/${id}`, { headers: ctx.auth })
  assert.equal(res.status, 200)
  return ((await res.json()) as { data: { status: string; metadata: Record<string, unknown> | null; paymentMethod: string; providerReference: string | null } }).data
}

describe("authorize + capture (manual capture flow)", () => {
  it("capture: manual session → pay → requires_capture → POST capture → succeeded", async () => {
    const session = await createSession({ capture: "manual" })
    const payRes = await pay(session.id, { card: CARD_OK })
    assert.equal(payRes.status, 200)
    let tx = await getTx(session.transactionId)
    assert.equal(tx.status, "requires_capture")
    assert.ok(tx.providerReference?.startsWith("ch_"))

    const cap = await app.request(`/api/transactions/${session.transactionId}/capture`, {
      method: "POST",
      headers: ctx.auth,
    })
    assert.equal(cap.status, 200)
    tx = await getTx(session.transactionId)
    assert.equal(tx.status, "succeeded")

    // re-capture → 409
    const again = await app.request(`/api/transactions/${session.transactionId}/capture`, {
      method: "POST",
      headers: ctx.auth,
    })
    assert.equal(again.status, 409)

    // re-pay of an authorized transaction → 409
    const rePay = await pay(session.id, { card: CARD_OK })
    assert.equal(rePay.status, 409)
  })

  it("void: manual session → pay → requires_capture → POST void → canceled", async () => {
    const session = await createSession({ capture: "manual" })
    assert.equal((await pay(session.id, { card: CARD_OK })).status, 200)
    assert.equal((await getTx(session.transactionId)).status, "requires_capture")

    const v = await app.request(`/api/transactions/${session.transactionId}/void`, {
      method: "POST",
      headers: ctx.auth,
    })
    assert.equal(v.status, 200)
    assert.equal((await getTx(session.transactionId)).status, "canceled")

    // void of a succeeded tx → 409
    const ok = await createSession()
    await pay(ok.id, { card: CARD_OK })
    const v2 = await app.request(`/api/transactions/${ok.transactionId}/void`, {
      method: "POST",
      headers: ctx.auth,
    })
    assert.equal(v2.status, 409)
  })
})

describe("wallets", () => {
  it("pay with { wallet } on a card session → succeeded + wallet metadata", async () => {
    const session = await createSession()
    const res = await pay(session.id, { wallet: "apple_pay" })
    assert.equal(res.status, 200)
    const tx = await getTx(session.transactionId)
    assert.equal(tx.status, "succeeded")
    assert.equal(tx.paymentMethod, "apple_pay")
    assert.equal((tx.metadata as { wallet?: { type?: string } })?.wallet?.type, "apple_pay")
  })

  it("wallet mismatch → 409 (apple_pay session paid with google_pay)", async () => {
    const session = await createSession({ paymentMethod: "apple_pay" })
    const res = await pay(session.id, { wallet: "google_pay" })
    assert.equal(res.status, 409)
    // matching wallet works
    const ok = await pay(session.id, { wallet: "apple_pay" })
    assert.equal(ok.status, 200)
  })

  it("card payload on a wallet-only session → 409", async () => {
    const session = await createSession({ paymentMethod: "google_pay" })
    const res = await pay(session.id, { card: CARD_OK })
    assert.equal(res.status, 409)
  })
})

describe("saved payment methods", () => {
  it("save from a paid transaction, list, use on a new session, delete", async () => {
    // 1. pay with a raw card
    const s1 = await createSession()
    assert.equal((await pay(s1.id, { card: CARD_OK })).status, 200)
    const tx = await getTx(s1.transactionId)
    assert.equal(tx.status, "succeeded")

    // 2. save the card from that transaction
    const save = await app.request("/api/payment-methods", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, transactionId: s1.transactionId }),
    })
    assert.equal(save.status, 201)
    const saved = ((await save.json()) as { data: { id: string; brand: string | null; last4: string | null } }).data
    assert.equal(saved.last4, "4242")
    assert.equal(saved.brand, "visa")

    // 3. list (never exposes the token)
    const list = await app.request(
      `/api/payment-methods?orgId=${ctx.org.id}&email=aux@test.dev`,
      { headers: ctx.auth },
    )
    assert.equal(list.status, 200)
    const rows = ((await list.json()) as { data: { id: string; token?: string }[] }).data
    assert.ok(rows.some((r) => r.id === saved.id))
    assert.ok(!("token" in (rows[0] ?? {})))

    // 4. public endpoint on a new session for the same email
    const s2 = await createSession()
    const pub = await app.request(`/api/checkout/${s2.id}/methods?email=aux@test.dev`)
    assert.equal(pub.status, 200)
    const pubRows = ((await pub.json()) as { data: { id: string }[] }).data
    assert.ok(pubRows.some((r) => r.id === saved.id))
    // wrong email → empty (no enumeration)
    const wrong = await app.request(`/api/checkout/${s2.id}/methods?email=other@test.dev`)
    assert.deepEqual(((await wrong.json()) as { data: unknown[] }).data, [])

    // 5. pay with the saved method
    const payRes = await pay(s2.id, { paymentMethodId: saved.id })
    assert.equal(payRes.status, 200)
    const tx2 = await getTx(s2.transactionId)
    assert.equal(tx2.status, "succeeded")
    assert.equal(
      (tx2.metadata as { card?: { last4?: string } })?.card?.last4,
      "4242",
    )

    // 6. delete
    const del = await app.request(`/api/payment-methods/${saved.id}`, {
      method: "DELETE",
      headers: ctx.auth,
    })
    assert.equal(del.status, 200)
    const list2 = await app.request(`/api/payment-methods?orgId=${ctx.org.id}`, {
      headers: ctx.auth,
    })
    assert.ok(
      !((await list2.json()) as { data: { id: string }[] }).data.some((r) => r.id === saved.id),
    )
  })

  it("payment method of another org → 404; cross-org list → 403", async () => {
    const other = await makeOrgWithKey()
    try {
      const s = await createSession()
      await pay(s.id, { card: CARD_OK })
      const save = await app.request("/api/payment-methods", {
        method: "POST",
        headers: { ...other.auth, ...json },
        body: JSON.stringify({ orgId: other.org.id, transactionId: s.transactionId }),
      })
      assert.equal(save.status, 404) // tx belongs to ctx.org, not other.org

      const cross = await app.request(`/api/payment-methods?orgId=${other.org.id}`, {
        headers: ctx.auth,
      })
      assert.equal(cross.status, 403)
    } finally {
      await cleanupOrg(other.org.id, other.user.id)
    }
  })
})

describe("disputes", () => {
  it("create → list → patch won; cross-org → 403", async () => {
    const s = await createSession()
    await pay(s.id, { card: CARD_OK })

    const create = await app.request("/api/disputes", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({
        orgId: ctx.org.id,
        transactionId: s.transactionId,
        reason: "fraudulent",
      }),
    })
    assert.equal(create.status, 201)
    const dispute = ((await create.json()) as { data: { id: string; status: string; amount: number; providerReference: string } }).data
    assert.equal(dispute.status, "open")
    assert.equal(dispute.amount, 25)
    assert.ok(dispute.providerReference.startsWith("dp_"))

    const list = await app.request(`/api/disputes?orgId=${ctx.org.id}`, { headers: ctx.auth })
    assert.ok(((await list.json()) as { data: { id: string }[] }).data.some((d) => d.id === dispute.id))

    const patch = await app.request(`/api/disputes/${dispute.id}`, {
      method: "PATCH",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({ status: "won" }),
    })
    assert.equal(patch.status, 200)
    assert.equal(
      ((await patch.json()) as { data: { status: string } }).data.status,
      "won",
    )

    // unknown tx → 404
    const bad = await app.request("/api/disputes", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({
        orgId: ctx.org.id,
        transactionId: crypto.randomUUID(),
        reason: "x",
      }),
    })
    assert.equal(bad.status, 404)
  })
})

describe("balance & payouts (approval flow)", () => {
  it("available = succeeded − paid payouts; over-balance → 409; payout request → pending; approve → paid po_…; reject → canceled", async () => {
    const before = await app.request(`/api/balance?orgId=${ctx.org.id}`, { headers: ctx.auth })
    assert.equal(before.status, 200)
    const beforeBal = ((await before.json()) as { data: { currencies: Record<string, { available: number }> } }).data
    const availableBefore = beforeBal.currencies.USD?.available ?? 0
    assert.ok(availableBefore >= 25, "earlier succeeded payments are in the balance")

    // over-balance → 409 at request time
    const tooMuch = await app.request("/api/payouts", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, amount: availableBefore + 1000, currency: "USD" }),
    })
    assert.equal(tooMuch.status, 409)

    // valid request → pending payout + pending approval (not settled yet)
    const ok = await app.request("/api/payouts", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, amount: 5, currency: "USD" }),
    })
    assert.equal(ok.status, 201)
    const created = ((await ok.json()) as {
      data: { payout: { id: string; status: string }; approval: { id: string; status: string; kind: string } }
    }).data
    assert.equal(created.payout.status, "pending")
    assert.equal(created.approval.status, "pending")
    assert.equal(created.approval.kind, "payout")

    // balance unchanged while pending
    const mid = await app.request(`/api/balance?orgId=${ctx.org.id}`, { headers: ctx.auth })
    const midBal = ((await mid.json()) as { data: { currencies: Record<string, { available: number }> } }).data
    assert.ok(Math.abs((midBal.currencies.USD?.available ?? 0) - availableBefore) < 0.001)

    // API key cannot approve → 403
    const viaKey = await app.request(`/api/approvals/${created.approval.id}/approve`, {
      method: "POST",
      headers: ctx.auth,
    })
    assert.equal(viaKey.status, 403)

    // owner session approves → paid with po_ reference; balance drops
    const token = await createUserSession(db, ctx.user.id)
    const ap = await app.request(`/api/approvals/${created.approval.id}/approve`, {
      method: "POST",
      headers: { cookie: `session=${token}` },
    })
    assert.equal(ap.status, 200)
    const apBody = (await ap.json()) as {
      data: { approval: { status: string; decidedBy: string | null }; payout: { status: string; providerReference: string } }
    }
    assert.equal(apBody.data.approval.status, "approved")
    assert.equal(apBody.data.approval.decidedBy, ctx.user.id)
    assert.equal(apBody.data.payout.status, "paid")
    assert.ok(apBody.data.payout.providerReference.startsWith("po_"))
    await db.delete(sessions).where(eq(sessions.userId, ctx.user.id))

    const after = await app.request(`/api/balance?orgId=${ctx.org.id}`, { headers: ctx.auth })
    const afterBal = ((await after.json()) as { data: { currencies: Record<string, { available: number }> } }).data
    assert.ok(Math.abs((afterBal.currencies.USD?.available ?? 0) - (availableBefore - 5)) < 0.001)

    // reject flow: another request → reject → payout canceled, balance unchanged
    const ok2 = await app.request("/api/payouts", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, amount: 2, currency: "USD" }),
    })
    const created2 = ((await ok2.json()) as { data: { payout: { id: string }; approval: { id: string } } }).data
    const token2 = await createUserSession(db, ctx.user.id)
    const rej = await app.request(`/api/approvals/${created2.approval.id}/reject`, {
      method: "POST",
      headers: { cookie: `session=${token2}` },
    })
    assert.equal(rej.status, 200)
    assert.equal(((await rej.json()) as { data: { status: string } }).data.status, "rejected")
    const payout2 = await app.request(`/api/payouts?orgId=${ctx.org.id}`, { headers: ctx.auth })
    const p2row = ((await payout2.json()) as { data: { id: string; status: string }[] }).data.find(
      (r) => r.id === created2.payout.id,
    )
    assert.equal(p2row?.status, "canceled")
    const after2 = await app.request(`/api/balance?orgId=${ctx.org.id}`, { headers: ctx.auth })
    const after2Bal = ((await after2.json()) as { data: { currencies: Record<string, { available: number }> } }).data
    assert.ok(Math.abs((after2Bal.currencies.USD?.available ?? 0) - (availableBefore - 5)) < 0.001)
    await db.delete(sessions).where(eq(sessions.userId, ctx.user.id))

    const list = await app.request(`/api/payouts?orgId=${ctx.org.id}`, { headers: ctx.auth })
    assert.ok(((await list.json()) as { data: { id: string }[] }).data.length >= 1)
  })
})

describe("approvals list", () => {
  it("GET /api/approvals lists with status filter and actor emails; cross-org → 403", async () => {
    // one pending approval exists from the payouts test (the rejected one) — request a fresh one
    const s = await createSession()
    await pay(s.id, { card: CARD_OK })
    const refund = await app.request(`/api/transactions/${s.transactionId}/refund`, {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: "{}",
    })
    assert.equal(refund.status, 202)

    const list = await app.request(`/api/approvals?orgId=${ctx.org.id}&status=pending`, {
      headers: ctx.auth,
    })
    assert.equal(list.status, 200)
    const rows = ((await list.json()) as {
      data: { id: string; kind: string; status: string; requestedByEmail: string | null; requestedVia: string }[]
    }).data
    assert.ok(rows.length >= 1)
    assert.ok(rows.every((r) => r.status === "pending"))
    assert.equal(rows[0]?.requestedVia, "api_key")
    assert.equal(rows[0]?.requestedByEmail, null)

    // cross-org → 403
    const other = await makeOrgWithKey()
    try {
      const cross = await app.request(`/api/approvals?orgId=${ctx.org.id}`, { headers: other.auth })
      assert.equal(cross.status, 403)
    } finally {
      await cleanupOrg(other.org.id, other.user.id)
    }
  })
})

describe("billing address on demo card pay", () => {
  it("pay with card.billing stores metadata.billing (and card name)", async () => {
    const s = await createSession()
    const res = await pay(s.id, {
      card: {
        ...CARD_OK,
        billing: { line1: "42 Test Ave", city: "Testville", postalCode: "12345", country: "gb" },
      },
    })
    assert.equal(res.status, 200)
    const tx = await getTx(s.transactionId)
    assert.equal(tx.status, "succeeded")
    const meta = tx.metadata as {
      billing?: { line1: string; country: string }
      card?: { name?: string; last4?: string }
    }
    assert.equal(meta.billing?.line1, "42 Test Ave")
    assert.equal(meta.billing?.country, "GB")
    assert.equal(meta.card?.name, "Test Buyer")
    assert.equal(meta.card?.last4, "4242")
  })
})

describe("checkout branding", () => {
  it("public checkout payload carries org brand (name/logoUrl/accentColor)", async () => {
    await db
      .update(organizations)
      .set({ logoUrl: "https://acme.test/logo.png", accentColor: "#2563eb" })
      .where(eq(organizations.id, ctx.org.id))
    const s = await createSession()
    const res = await app.request(`/api/checkout/${s.id}`)
    assert.equal(res.status, 200)
    const { data } = (await res.json()) as {
      data: { brand: { name: string; logoUrl: string | null; accentColor: string | null } | null }
    }
    assert.ok(data.brand)
    assert.equal(data.brand.logoUrl, "https://acme.test/logo.png")
    assert.equal(data.brand.accentColor, "#2563eb")
    assert.equal(data.brand.name, ctx.org.name)
    // cleanup
    await db
      .update(organizations)
      .set({ logoUrl: null, accentColor: null })
      .where(eq(organizations.id, ctx.org.id))
  })
})

describe("feedback (help page)", () => {
  it("member can submit; owner/admin can list; member cannot list (403); no org → 400", async () => {
    const token = await createUserSession(db, ctx.user.id)
    const cookie = { cookie: `session=${token}` }

    // submit (active-org cookie absent → pass orgId explicitly)
    const post = await app.request("/api/feedback", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, category: "idea", message: "Add a dark mode toggle please" }),
    })
    assert.equal(post.status, 201)
    const fb = ((await post.json()) as { data: { id: string; category: string; email: string } }).data
    assert.equal(fb.category, "idea")
    assert.equal(fb.email, ctx.user.email)

    // list as owner → 200 and contains it
    const list = await app.request(`/api/feedback?orgId=${ctx.org.id}`, { headers: cookie })
    assert.equal(list.status, 200)
    assert.ok(((await list.json()) as { data: { id: string }[] }).data.some((f) => f.id === fb.id))

    // member cannot list → 403
    const member = await db
      .insert(users)
      .values({ email: `fb-${Math.random().toString(36).slice(2, 8)}@test.dev`, name: "M", passwordHash: hashPassword("pw") })
      .returning()
    await db.insert(memberships).values({ orgId: ctx.org.id, userId: member[0]!.id, role: "member" })
    const memberToken = await createUserSession(db, member[0]!.id)
    const memberList = await app.request(`/api/feedback?orgId=${ctx.org.id}`, {
      headers: { cookie: `session=${memberToken}` },
    })
    assert.equal(memberList.status, 403)
    // member can still submit to the org
    const memberPost = await app.request("/api/feedback", {
      method: "POST",
      headers: { cookie: `session=${memberToken}`, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, category: "bug", message: "button overlaps" }),
    })
    assert.equal(memberPost.status, 201)
    await db.delete(sessions).where(eq(sessions.userId, member[0]!.id))
    await db.delete(memberships).where(eq(memberships.userId, member[0]!.id))
    await db.delete(users).where(eq(users.id, member[0]!.id))

    // no org resolvable → 400
    const noOrg = await app.request("/api/feedback", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({ category: "other", message: "no org here" }),
    })
    assert.equal(noOrg.status, 400)

    // API key cannot use feedback (session-only route) → 401
    const viaKey = await app.request("/api/feedback", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, category: "other", message: "key attempt" }),
    })
    assert.equal(viaKey.status, 401)
    await db.delete(sessions).where(eq(sessions.userId, ctx.user.id))
  })
})
