import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"

import { createSession, resetRateLimits, sessions, ssoClients } from "@workspace/auth"
import { eq, inArray } from "drizzle-orm"

import app from "../../app"
import { client, db } from "../../db"
import { auditLogs, transactions, webhookEndpoints } from "../../db/schema"
import { setDnsLookup } from "../../lib/webhooks"
import { cleanupOrg, makeOrgWithKey } from "./helpers"

const json = { "content-type": "application/json" }

let ctx: Awaited<ReturnType<typeof makeOrgWithKey>>
let cookie: Record<string, string>

before(async () => {
  resetRateLimits()
  ctx = await makeOrgWithKey()
  const token = await createSession(db, ctx.user.id)
  cookie = { cookie: `session=${token}` }
  await db.insert(ssoClients).values({
    clientId: `sec-${ctx.org.id.slice(0, 8)}`,
    name: "sec test client",
    redirectUris: ["http://localhost:3000"],
  })
})

after(async () => {
  await db.delete(auditLogs).where(eq(auditLogs.orgId, ctx.org.id))
  await db.delete(webhookEndpoints).where(eq(webhookEndpoints.orgId, ctx.org.id))
  await db.delete(ssoClients).where(eq(ssoClients.clientId, `sec-${ctx.org.id.slice(0, 8)}`))
  await db.delete(sessions).where(eq(sessions.userId, ctx.user.id))
  await cleanupOrg(ctx.org.id, ctx.user.id)
  await client.end()
})

const clientId = () => `sec-${ctx.org.id.slice(0, 8)}`

describe("SSO redirect_uri validation (open-redirect guard)", () => {
  it("rejects lookalike origins and non-http schemes, accepts exact + subpath", async () => {
    const bad = [
      "http://localhost:3000.evil.com",
      "https://localhost:3000@evil.com",
      "http://evil.com/localhost:3000",
      "file:///etc/passwd",
      "http://localhost:3000.evil.com/",
    ]
    for (const redirect_uri of bad) {
      const res = await app.request(
        `/api/auth/sso/authorize?client_id=${clientId()}&redirect_uri=${encodeURIComponent(redirect_uri)}&state=x`,
      )
      assert.equal(res.status, 400, redirect_uri)
    }
    const okExact = await app.request(
      `/api/auth/sso/authorize?client_id=${clientId()}&redirect_uri=${encodeURIComponent("http://localhost:3000")}&state=x`,
    )
    assert.notEqual(okExact.status, 400) // redirects (302) or 200 — not rejected
    const okSub = await app.request(
      `/api/auth/sso/authorize?client_id=${clientId()}&redirect_uri=${encodeURIComponent("http://localhost:3000/Transactions")}&state=x`,
    )
    assert.notEqual(okSub.status, 400)
  })

  it("sso/resolve requires the one-time state cookie", async () => {
    // without cookie → 400
    const noCookie = await app.request(
      `/api/auth/sso/resolve?client_id=${clientId()}&redirect_uri=${encodeURIComponent("http://localhost:3000")}&state=abc`,
      { headers: cookie },
    )
    assert.equal(noCookie.status, 400)

    // authorize sets the cookie bound to the state
    const auth = await app.request(
      `/api/auth/sso/authorize?client_id=${clientId()}&redirect_uri=${encodeURIComponent("http://localhost:3000")}&state=abc123`,
    )
    const setCookie = auth.headers.get("set-cookie") ?? ""
    const m = setCookie.match(/sso_state=([^;]+)/)
    assert.ok(m, "authorize sets sso_state cookie")

    const ok = await app.request(
      `/api/auth/sso/resolve?client_id=${clientId()}&redirect_uri=${encodeURIComponent("http://localhost:3000")}&state=abc123`,
      { headers: { ...cookie, cookie: `${cookie.cookie}; sso_state=${m![1]}` } },
    )
    assert.equal(ok.status, 200)
    const body = (await ok.json()) as { data: { redirectTo: string } }
    assert.equal(body.data.redirectTo, "http://localhost:3000/?state=abc123")

    // wrong state → 400
    const wrong = await app.request(
      `/api/auth/sso/resolve?client_id=${clientId()}&redirect_uri=${encodeURIComponent("http://localhost:3000")}&state=wrong`,
      { headers: { ...cookie, cookie: `${cookie.cookie}; sso_state=${m![1]}` } },
    )
    assert.equal(wrong.status, 400)
  })
})

describe("webhook URL SSRF guard", () => {
  it("rejects non-http(s) and internal/private/loopback targets", async () => {
    const bad = [
      "file:///etc/passwd",
      "http://127.0.0.1/x",
      "http://localhost/x",
      "http://10.0.0.5/x",
      "http://192.168.1.1/x",
      "http://172.16.0.1/x",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/x",
      "http://metadata.google.internal/x",
      "http://printer.local/x",
    ]
    for (const url of bad) {
      const res = await app.request("/api/webhooks", {
        method: "POST",
        headers: { ...cookie, ...json },
        body: JSON.stringify({ orgId: ctx.org.id, url, events: ["*"] }),
      })
      assert.equal(res.status, 400, url)
    }
    const ok = await app.request("/api/webhooks", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({ orgId: ctx.org.id, url: "https://example.com/hook", events: ["*"] }),
    })
    assert.equal(ok.status, 201)
  })
})

describe("webhook DNS-rebinding guard", () => {
  it("rejects a public-looking hostname that resolves to a private IP", async () => {
    setDnsLookup((async () => [{ address: "127.0.0.1", family: 4 }]) as never)
    try {
      const res = await app.request("/api/webhooks", {
        method: "POST",
        headers: { ...cookie, ...json },
        body: JSON.stringify({ orgId: ctx.org.id, url: "https://rebind.example.com/hook", events: ["*"] }),
      })
      assert.equal(res.status, 400)
    } finally {
      setDnsLookup(null)
    }
    // and accepts when it resolves publicly
    setDnsLookup((async () => [{ address: "93.184.216.34", family: 4 }]) as never)
    try {
      const ok = await app.request("/api/webhooks", {
        method: "POST",
        headers: { ...cookie, ...json },
        body: JSON.stringify({ orgId: ctx.org.id, url: "https://rebind.example.com/hook", events: ["*"] }),
      })
      assert.equal(ok.status, 201)
    } finally {
      setDnsLookup(null)
    }
  })
})

describe("CSV formula-injection guard", () => {
  it("neutralizes cells starting with = + - @", async () => {
    await app.request("/api/transactions", {
      method: "POST",
      headers: { ...cookie, ...json },
      body: JSON.stringify({
        amount: 1,
        currency: "USD",
        customerEmail: "csv@test.dev",
        paymentMethod: "card",
        description: "=HYPERLINK(\"http://evil\")",
      }),
    })
    const res = await app.request("/api/transactions?format=csv&q=csv@test.dev", {
      headers: cookie,
    })
    const text = await res.text()
    const line = text.trim().split("\n").find((l) => l.includes("csv@test.dev"))
    assert.ok(line)
    assert.ok(line.includes("'=HYPERLINK"), line)
  })
})

describe("auth endpoint rate limits", () => {
  it("login → 429 after 10 attempts per IP; magic-link → 429 after 5", async () => {
    resetRateLimits()
    let last = 0
    for (let i = 0; i < 11; i++) {
      const res = await app.request("/api/auth/login", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ email: "nobody@test.dev", password: "wrongwrong" }),
      })
      last = res.status
    }
    assert.equal(last, 429)

    resetRateLimits()
    let magicLast = 0
    for (let i = 0; i < 6; i++) {
      const res = await app.request("/api/auth/magic-link", {
        method: "POST",
        headers: json,
        body: JSON.stringify({ email: "bomb@test.dev" }),
      })
      magicLast = res.status
    }
    assert.equal(magicLast, 429)
    resetRateLimits()
  })
})

describe("CORS allowlist", () => {
  it("evil origin gets no ACAO header; first-party origin does", async () => {
    const evil = await app.request("/api/transactions", {
      method: "OPTIONS",
      headers: {
        origin: "https://evil.com",
        "access-control-request-method": "GET",
      },
    })
    assert.equal(evil.headers.get("access-control-allow-origin"), null)

    const good = await app.request("/api/transactions", {
      method: "OPTIONS",
      headers: {
        origin: "http://localhost:3000",
        "access-control-request-method": "GET",
      },
    })
    assert.equal(good.headers.get("access-control-allow-origin"), "http://localhost:3000")
  })
})
