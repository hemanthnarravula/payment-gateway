import assert from "node:assert/strict"
import { createHash, createHmac } from "node:crypto"
import { afterEach, describe, it } from "node:test"

import {
  authorizeWithTransientToken,
  createCaptureContext,
  setPspFetch,
  type CybersourceCredentials,
} from "../cybersource"

const CREDS: CybersourceCredentials = {
  merchantId: "testrest",
  keyId: "08c94330-f618-42a3-b09d-e1e43be5efda",
  secretKey: "yBJxy6LjM2TmcPGu+GaJrHtkke25fPpUX+UY6/L/1tE=",
}

function fakeJwt(payload: object): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url")
  return `${b64({ alg: "RS256", typ: "JWT" })}.${b64(payload)}.fakesig`
}

function mockFetch(handler: (url: string, init: { headers: Record<string, string>; body?: string }) => { status: number; body: unknown }) {
  const calls: { url: string; init: { headers: Record<string, string>; body?: string } }[] = []
  const f = (async (url: unknown, init: unknown) => {
    const call = { url: String(url), init: init as { headers: Record<string, string>; body?: string } }
    calls.push(call)
    const { status, body } = handler(call.url, call.init)
    return {
      status,
      ok: status >= 200 && status < 300,
      text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    } as Response
  }) as typeof fetch
  setPspFetch(f)
  return calls
}

afterEach(() => setPspFetch(null))

describe("cybersource client (apitest.cybersource.com)", () => {
  it("createCaptureContext posts /microform/v2/sessions with HTTP signature headers and parses the JWT", async () => {
    const jwt = fakeJwt({
      flx: {
        path: "/flex/v2/tokens",
        data: Buffer.from(
          JSON.stringify({
            clientLibrary: "https://testflex.cybersource.com/microform/flex-microform-v2.min.js",
            clientLibraryIntegrity: "sha384-abc",
          }),
        ).toString("base64"),
      },
    })
    const calls = mockFetch((url) => {
      assert.equal(url, "https://apitest.cybersource.com/microform/v2/sessions")
      return { status: 201, body: jwt }
    })
    const ctx = await createCaptureContext(CREDS, ["http://localhost:3003"])
    assert.equal(ctx.captureContext, jwt)
    assert.equal(ctx.clientLibrary, "https://testflex.cybersource.com/microform/flex-microform-v2.min.js")
    assert.equal(ctx.clientLibraryIntegrity, "sha384-abc")

    const init = calls[0]!.init
    const headers = init.headers
    assert.equal(headers["v-c-merchant-id"], "testrest")
    assert.match(headers["date"]!, /GMT$/)
    // digest = base64(sha256(body))
    const expectedDigest = `SHA-256=${createHash("sha256").update(init.body!, "utf8").digest("base64")}`
    assert.equal(headers.digest, expectedDigest)
    // signature header structure
    const signature = headers.signature!
    assert.match(
      signature,
      /^keyid="08c94330-f618-42a3-b09d-e1e43be5efda", algorithm="HmacSHA256", headers="host date request-target digest v-c-merchant-id", signature="[A-Za-z0-9+/=]+"$/,
    )
    // body shape
    const body = JSON.parse(init.body!)
    assert.equal(body.clientVersion, "v2")
    assert.deepEqual(body.targetOrigins, ["http://localhost:3003"])
    assert.ok(body.allowedCardNetworks.includes("VISA"))
    // verify the signature is the HMAC of the expected signing string
    const signingString = [
      "host: apitest.cybersource.com",
      `date: ${headers.date}`,
      "request-target: post /microform/v2/sessions",
      `digest: ${expectedDigest}`,
      "v-c-merchant-id: testrest",
    ].join("\n")
    const expectedSig = createHmac("sha256", Buffer.from(CREDS.secretKey, "base64"))
      .update(signingString, "utf8")
      .digest("base64")
    assert.ok(signature.includes(`signature="${expectedSig}"`), "HMAC signature matches")
  })

  it("authorizeWithTransientToken posts /pts/v2/payments with the transient token", async () => {
    const calls = mockFetch((url, init) => {
      assert.equal(url, "https://apitest.cybersource.com/pts/v2/payments")
      const body = JSON.parse(init.body!)
      assert.equal(body.tokenInformation.transientTokenJwt, "eyJ_fake.jwt")
      assert.equal(body.orderInformation.amountDetails.totalAmount, "42.50")
      assert.equal(body.orderInformation.amountDetails.currency, "USD")
      assert.equal(body.clientReferenceInformation.code, "tx_abcd1234")
      return { status: 201, body: { id: "7000000000001234567890", status: "AUTHORIZED" } }
    })
    const result = await authorizeWithTransientToken(CREDS, "eyJ_fake.jwt", {
      amount: 42.5,
      currency: "USD",
      referenceCode: "tx_abcd1234",
      email: "buyer@example.com",
    })
    assert.equal(result.ok, true)
    assert.equal(result.id, "7000000000001234567890")
    assert.equal(result.status, "AUTHORIZED")
    assert.ok(calls[0])
  })

  it("maps a PSP decline to ok=false with the PSP message", async () => {
    mockFetch(() => ({
      status: 400,
      body: { status: "DECLINED", errorInformation: { message: "Declined by issuer" } },
    }))
    const result = await authorizeWithTransientToken(CREDS, "eyJ_fake.jwt", {
      amount: 1,
      currency: "USD",
      referenceCode: "tx_x",
      email: "x@y.dev",
    })
    assert.equal(result.ok, false)
    assert.equal(result.message, "Declined by issuer")
  })

  it("throws PspError when capture context fails", async () => {
    mockFetch(() => ({ status: 401, body: { message: "authentication failed" } }))
    await assert.rejects(createCaptureContext(CREDS, ["http://localhost:3003"]), /capture context failed \(401\)/)
  })
})
