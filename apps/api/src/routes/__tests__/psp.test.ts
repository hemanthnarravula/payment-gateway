import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"

import { eq } from "drizzle-orm"

import { createSession, sessions } from "@workspace/auth"

import app from "../../app"
import { client, db } from "../../db"
import { pspConnections } from "../../db/schema"
import { decryptCredentials, isEncryptedBlob } from "../../lib/crypto"
import { getActivePspConnection } from "../../psp"
import { setPspFetch } from "../../psp/cybersource"
import { cleanupOrg, makeOrgWithKey } from "./helpers"

const json = { "content-type": "application/json" }

const CYBERSOURCE = {
  provider: "cybersource",
  name: "Cybersource test",
  mode: "test",
  credentials: { merchantId: "acme_merchant", keyId: "key-123", secretKey: "topsecret" },
  isDefault: true,
}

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
  await db.delete(sessions).where(eq(sessions.userId, ctx.user.id))
  await cleanupOrg(ctx.org.id, ctx.user.id)
  await cleanupOrg(other.org.id, other.user.id)
  await client.end()
})

describe("psp-connections", () => {
  it("requires a session (API key alone is not enough)", async () => {
    const res = await app.request(`/api/psp-connections?orgId=${ctx.org.id}`, {
      headers: ctx.auth,
    })
    assert.equal(res.status, 401)
  })

  it("creates a connection but never returns the secrets", async () => {
    const res = await app.request("/api/psp-connections", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, ...CYBERSOURCE }),
    })
    assert.equal(res.status, 201)
    const body = (await res.json()) as { data: Record<string, unknown> }
    assert.equal(body.data.provider, "cybersource")
    assert.equal(body.data.isDefault, true)
    assert.deepEqual(
      [...(body.data.credentialFields as string[])].sort(),
      ["keyId", "merchantId", "secretKey"],
    )
    assert.ok(!("credentials" in body.data), "credentials must not be returned")
    assert.ok(!JSON.stringify(body.data).includes("topsecret"))

    // at rest the credentials are an encrypted envelope, not plaintext
    const raw = await db
      .select()
      .from(pspConnections)
      .where(eq(pspConnections.orgId, ctx.org.id))
    const stored = raw.find((r) => r.name === CYBERSOURCE.name)
    assert.ok(stored)
    assert.ok(isEncryptedBlob(stored.credentials), "stored credentials are encrypted")
    assert.ok(!JSON.stringify(stored.credentials).includes("topsecret"))
    assert.equal(
      (decryptCredentials(stored.credentials) as Record<string, string>).secretKey,
      "topsecret",
      "decrypts back for the PSP call",
    )
  })

  it("validates provider-specific credentials (400)", async () => {
    const res = await app.request("/api/psp-connections", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({
        orgId: ctx.org.id,
        provider: "cybersource",
        name: "bad",
        credentials: { merchantId: "m" }, // missing keyId/secretKey
      }),
    })
    assert.equal(res.status, 400)
  })

  it("lists masked connections for the org; cross-org is 403", async () => {
    const mine = await app.request(`/api/psp-connections?orgId=${ctx.org.id}`, {
      headers: cookie,
    })
    const mineBody = (await mine.json()) as { data: { name: string }[] }
    assert.ok(mineBody.data.some((c) => c.name === CYBERSOURCE.name))

    const foreign = await app.request(`/api/psp-connections?orgId=${other.org.id}`, {
      headers: cookie,
    })
    assert.equal(foreign.status, 403)
  })

  it("patch merges credentials and flips the default; delete removes", async () => {
    const list = await app.request(`/api/psp-connections?orgId=${ctx.org.id}`, {
      headers: cookie,
    })
    const { data: rows } = (await list.json()) as { data: { id: string; isDefault: boolean }[] }
    const first = rows.find((r) => r.isDefault)
    assert.ok(first)

    // add a second (adyen) connection as default → first should lose default
    const created = await app.request("/api/psp-connections", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({
        orgId: ctx.org.id,
        provider: "adyen",
        name: "Adyen test",
        mode: "test",
        credentials: { apiKey: "adyen-secret", merchantAccount: "AcmeTest" },
        isDefault: true,
      }),
    })
    assert.equal(created.status, 201)

    const afterCreate = await app.request(`/api/psp-connections?orgId=${ctx.org.id}`, {
      headers: cookie,
    })
    const { data: afterRows } = (await afterCreate.json()) as {
      data: { id: string; isDefault: boolean; name: string }[]
    }
    assert.equal(afterRows.filter((r) => r.isDefault).length, 1)
    assert.equal(afterRows.find((r) => r.name === "Adyen test")?.isDefault, true)

    // patch the cybersource one: rename + merge one credential field
    const patched = await app.request(`/api/psp-connections/${first.id}`, {
      method: "PATCH",
      headers: { ...cookie, ...json },
      body: JSON.stringify({ name: "Cybersource prod", credentials: { merchantId: "acme_prod" } }),
    })
    assert.equal(patched.status, 200)
    const patchedBody = (await patched.json()) as { data: { name: string } }
    assert.equal(patchedBody.data.name, "Cybersource prod")
    const stored = await db
      .select()
      .from(pspConnections)
      .where(eq(pspConnections.id, first.id))
    const storedCreds = decryptCredentials(stored[0]!.credentials) as Record<string, string>
    assert.equal(storedCreds.merchantId, "acme_prod", "patch merges credentials")
    assert.equal(storedCreds.secretKey, "topsecret", "untouched secret preserved")
    assert.ok(isEncryptedBlob(stored[0]!.credentials), "still encrypted after patch")

    const del = await app.request(`/api/psp-connections/${first.id}`, {
      method: "DELETE",
      headers: cookie,
    })
    assert.equal(del.status, 200)
    const gone = await app.request(`/api/psp-connections/${first.id}`, {
      method: "DELETE",
      headers: cookie,
    })
    assert.equal(gone.status, 404)
  })

  it("charges record which PSP connection handled them (metadata.psp)", async () => {
    // create tx + session via API key, then pay
    const txRes = await app.request("/api/transactions", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({
        amount: 5,
        currency: "USD",
        customerEmail: "psp@test.dev",
        paymentMethod: "card",
      }),
    })
    const { data: tx } = (await txRes.json()) as { data: { id: string } }
    const csRes = await app.request(`/api/transactions/${tx.id}/checkout`, {
      method: "POST",
      headers: ctx.auth,
    })
    const { data: session } = (await csRes.json()) as { data: { id: string } }

    const pay = await app.request(`/api/checkout/${session.id}/pay`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({
        card: { name: "T", number: "4242424242424242", expMonth: 12, expYear: 2030, cvc: "123" },
      }),
    })
    assert.equal(pay.status, 200)
    const payBody = (await pay.json()) as {
      data: { status: string; metadata: { psp?: { provider: string; mode: string } } }
    }
    assert.equal(payBody.data.status, "succeeded")
    // the remaining default connection (adyen) handled it
    assert.equal(payBody.data.metadata.psp?.provider, "adyen")
    assert.equal(payBody.data.metadata.psp?.mode, "test")

    // the seam returns decrypted credentials for the PSP call
    const conn = await getActivePspConnection(ctx.org.id)
    assert.ok(conn)
    assert.equal(conn.provider, "adyen")
    assert.equal((conn.credentials as Record<string, string>).apiKey, "adyen-secret")
  })
})

describe("cybersource flex microform flow", () => {
  function fakeJwt(payload: object): string {
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url")
    return `${b64({ alg: "RS256" })}.${b64(payload)}.sig`
  }

  it("flex-context returns 501 without a cybersource connection, 200 with one (mocked PSP)", async () => {
    const txRes = await app.request("/api/transactions", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({
        amount: 9,
        currency: "USD",
        customerEmail: "flex@test.dev",
        paymentMethod: "card",
      }),
    })
    const { data: tx } = (await txRes.json()) as { data: { id: string } }
    const csRes = await app.request(`/api/transactions/${tx.id}/checkout`, {
      method: "POST",
      headers: ctx.auth,
    })
    const { data: session } = (await csRes.json()) as { data: { id: string } }

    // org currently has only the adyen connection → 501
    const noCybs = await app.request(`/api/checkout/${session.id}/flex-context`, { method: "POST" })
    assert.equal(noCybs.status, 501)

    // add a cybersource connection and mock the PSP
    await app.request("/api/psp-connections", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({
        orgId: ctx.org.id,
        provider: "cybersource",
        name: "Cybersource sandbox",
        mode: "test",
        isDefault: true,
        credentials: { merchantId: "testrest", keyId: "k", secretKey: "czNjcmV0" },
      }),
    })
    const jwt = fakeJwt({
      ctx: [{ data: { clientLibrary: "https://testflex.cybersource.com/microform/flex-microform-v2.min.js", clientLibraryIntegrity: "sha384-x" } }],
    })
    setPspFetch((async () => ({
      status: 200,
      ok: true,
      text: async () => jwt,
    })) as unknown as typeof fetch)
    try {
      const ok = await app.request(`/api/checkout/${session.id}/flex-context`, { method: "POST" })
      assert.equal(ok.status, 200)
      const body = (await ok.json()) as { data: { captureContext: string; clientLibrary: string } }
      assert.equal(body.data.captureContext, jwt)
      assert.equal(body.data.clientLibrary, "https://testflex.cybersource.com/microform/flex-microform-v2.min.js")

      // pay with a transient token → mocked PSP authorizes → succeeded with PSP id
      setPspFetch((async () => ({
        status: 201,
        ok: true,
        text: async () => JSON.stringify({ id: "psp_txn_123", status: "AUTHORIZED" }),
      })) as unknown as typeof fetch)
      const pay = await app.request(`/api/checkout/${session.id}/pay`, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ transientToken: "eyJ_flex.token.here" }),
      })
      assert.equal(pay.status, 200)
      const payBody = (await pay.json()) as {
        data: { status: string; providerReference: string; metadata: { psp: { provider: string } } }
      }
      assert.equal(payBody.data.status, "succeeded")
      assert.equal(payBody.data.providerReference, "psp_txn_123")
      assert.equal(payBody.data.metadata.psp.provider, "cybersource")

      // decline path: PSP says no → 402 + failed
      const tx2 = await app.request("/api/transactions", {
        method: "POST",
        headers: { ...ctx.auth, ...json },
        body: JSON.stringify({ amount: 3, currency: "USD", customerEmail: "f2@t.dev", paymentMethod: "card" }),
      })
      const { data: tx2Data } = (await tx2.json()) as { data: { id: string } }
      const cs2 = await app.request(`/api/transactions/${tx2Data.id}/checkout`, { method: "POST", headers: ctx.auth })
      const { data: session2 } = (await cs2.json()) as { data: { id: string } }
      setPspFetch((async () => ({
        status: 400,
        ok: false,
        text: async () => JSON.stringify({ status: "DECLINED", errorInformation: { message: "insufficient funds" } }),
      })) as unknown as typeof fetch)
      const pay2 = await app.request(`/api/checkout/${session2.id}/pay`, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ transientToken: "eyJ_flex.token.here" }),
      })
      assert.equal(pay2.status, 402)
      const pay2Body = (await pay2.json()) as { error: string; data: { status: string } }
      assert.equal(pay2Body.error, "insufficient funds")
      assert.equal(pay2Body.data.status, "failed")
    } finally {
      setPspFetch(null)
    }
  })

  it("flex-context 404 for unknown session", async () => {
    const res = await app.request(`/api/checkout/${crypto.randomUUID()}/flex-context`, { method: "POST" })
    assert.equal(res.status, 404)
  })
})

describe("billing address (AVS)", () => {
  it("transientToken pay forwards billing as Cybersource billTo and stores metadata.billing", async () => {
    // org with a Cybersource connection
    await app.request("/api/psp-connections", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({
        orgId: ctx.org.id,
        provider: "cybersource",
        name: "Cybersource billing test",
        mode: "test",
        isDefault: true,
        credentials: { merchantId: "testrest", keyId: "k", secretKey: "czNjcmV0" },
      }),
    })
    const tx = await app.request("/api/transactions", {
      method: "POST",
      headers: { ...ctx.auth, ...json },
      body: JSON.stringify({ amount: 12, currency: "USD", customerEmail: "bill@t.dev", paymentMethod: "card" }),
    })
    const { data: txData } = (await tx.json()) as { data: { id: string } }
    const cs = await app.request(`/api/transactions/${txData.id}/checkout`, { method: "POST", headers: ctx.auth })
    const { data: session } = (await cs.json()) as { data: { id: string } }

    let captured: Record<string, unknown> | null = null
    setPspFetch((async (_url: unknown, init?: { body?: string }) => {
      captured = init?.body ? JSON.parse(init.body) : null
      return {
        status: 201,
        ok: true,
        text: async () => JSON.stringify({ id: "psp_bill_1", status: "AUTHORIZED" }),
      }
    }) as unknown as typeof fetch)
    try {
      const pay = await app.request(`/api/checkout/${session.id}/pay`, {
        method: "POST",
        headers: json,
        body: JSON.stringify({
          transientToken: "eyJ_flex.billing.here",
          billing: { line1: "1 Visa Way", city: "Foster City", state: "CA", postalCode: "94404", country: "us" },
        }),
      })
      assert.equal(pay.status, 200)
      const payBody = (await pay.json()) as {
        data: { status: string; metadata: { billing: { country: string; line1: string } } }
      }
      assert.equal(payBody.data.status, "succeeded")
      assert.equal(payBody.data.metadata.billing.country, "US") // normalized to upper-case
      assert.equal(payBody.data.metadata.billing.line1, "1 Visa Way")

      const orderInfo = (captured as unknown as { orderInformation?: { billTo?: Record<string, unknown> } } | null)?.orderInformation
      assert.ok(orderInfo?.billTo, "billTo sent to PSP")
      assert.equal(orderInfo?.billTo?.address1, "1 Visa Way")
      assert.equal(orderInfo?.billTo?.locality, "Foster City")
      assert.equal(orderInfo?.billTo?.administrativeArea, "CA")
      assert.equal(orderInfo?.billTo?.postalCode, "94404")
      assert.equal(orderInfo?.billTo?.country, "US")
      assert.equal(orderInfo?.billTo?.email, "bill@t.dev")
    } finally {
      setPspFetch(null)
    }
  })
})
