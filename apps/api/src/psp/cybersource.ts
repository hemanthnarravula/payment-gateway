import { createHash, createHmac, randomBytes } from "node:crypto"

/**
 * Cybersource REST client (sandbox `apitest.cybersource.com` by default) using
 * HTTP Signature auth (v-c-merchant-id + HMAC-SHA256 signature), matching the
 * official cybersource-rest-client SDK. Used for:
 *  - Flex Microform capture context:  POST /microform/v2/sessions
 *  - Payment with transient token:   POST /pts/v2/payments
 *
 * Credentials come from the org's psp_connections row (decrypted):
 * { merchantId, keyId, secretKey }.
 */

export type CybersourceCredentials = {
  merchantId: string
  keyId: string
  secretKey: string // base64 shared secret
}

const SANDBOX_HOST = "apitest.cybersource.com"
const PROD_HOST = "api.cybersource.com"

export type PspFetch = typeof fetch

let fetchImpl: PspFetch = fetch
/** Test hook: inject a mock fetch. */
export function setPspFetch(f: PspFetch | null) {
  fetchImpl = f ?? fetch
}

function httpDate(d: Date): string {
  return d.toUTCString()
}

function sign(
  creds: CybersourceCredentials,
  host: string,
  method: string,
  path: string,
  body: string | undefined,
  date: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    host,
    date,
    "v-c-merchant-id": creds.merchantId,
  }
  const headerNames = ["host", "date", "request-target"]
  let signingString = `host: ${host}\ndate: ${date}\nrequest-target: ${method.toLowerCase()} ${path}\n`
  if (body !== undefined) {
    const digest = `SHA-256=${createHash("sha256").update(body, "utf8").digest("base64")}`
    headers.digest = digest
    headerNames.push("digest")
    signingString += `digest: ${digest}\n`
  }
  headerNames.push("v-c-merchant-id")
  signingString += `v-c-merchant-id: ${creds.merchantId}`
  const key = Buffer.from(creds.secretKey, "base64")
  const signature = createHmac("sha256", key).update(signingString, "utf8").digest("base64")
  headers.signature =
    `keyid="${creds.keyId}", algorithm="HmacSHA256", ` +
    `headers="${headerNames.join(" ")}", signature="${signature}"`
  return headers
}

async function cybsRequest<T>(
  creds: CybersourceCredentials,
  host: string,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<{ status: number; data: T }> {
  const bodyStr = body === undefined ? undefined : JSON.stringify(body)
  const date = httpDate(new Date())
  const headers = sign(creds, host, method, path, bodyStr, date)
  const res = await fetchImpl(`https://${host}${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json", accept: "application/json" },
    body: bodyStr,
  })
  const text = await res.text()
  let data: T
  try {
    data = JSON.parse(text) as T
  } catch {
    data = text as unknown as T
  }
  return { status: res.status, data }
}

// ── Flex Microform ──────────────────────────────────────────────────────────

export type CaptureContext = {
  /** Signed JWT passed to `new Flex(captureContext)` in the browser. */
  captureContext: string
  /** Client library URL + integrity extracted from the JWT payload. */
  clientLibrary: string
  clientLibraryIntegrity: string | null
}

const CARD_NETWORKS = [
  "VISA", "MASTERCARD", "AMEX", "CARNET", "CARTESBANCAIRES", "CUP", "DINERSCLUB",
  "DISCOVER", "EFTPOS", "ELO", "JCB", "JCREW", "MADA", "MAESTRO", "MEEZA",
]

/** POST /microform/v2/sessions — create a capture context for Microform. */
export async function createCaptureContext(
  creds: CybersourceCredentials,
  targetOrigins: string[],
  host = SANDBOX_HOST,
): Promise<CaptureContext> {
  const { status, data } = await cybsRequest<{ ctx?: { data?: Record<string, unknown> }[] } & string>(
    creds,
    host,
    "POST",
    "/microform/v2/sessions",
    {
      clientVersion: "v2",
      targetOrigins,
      allowedCardNetworks: CARD_NETWORKS,
      allowedPaymentTypes: ["CARD"],
    },
  )
  // The endpoint returns the capture context as a bare JWT (content-type: application/jwt)
  const jwt = typeof data === "string" ? data : (data as unknown as string)
  if (!(status >= 200 && status < 300) || typeof jwt !== "string" || !jwt.includes(".")) {
    throw new PspError(`Cybersource capture context failed (${status})`, status, data)
  }
  const payload = JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64").toString("utf8")) as {
    // v1 shape: ctx[0].data; v2 shape: flx.data (base64-encoded JSON)
    ctx?: { data?: { clientLibrary?: string; clientLibraryIntegrity?: string } }[]
    flx?: { data?: string }
  }
  let ctxData: { clientLibrary?: string; clientLibraryIntegrity?: string } = {}
  if (payload.ctx?.[0]?.data) {
    ctxData = payload.ctx[0].data
  } else if (payload.flx?.data) {
    ctxData = JSON.parse(Buffer.from(payload.flx.data, "base64").toString("utf8"))
  }
  return {
    captureContext: jwt,
    clientLibrary: ctxData.clientLibrary ?? `https://${host}/microform/flex-microform-v2.min.js`,
    clientLibraryIntegrity: ctxData.clientLibraryIntegrity ?? null,
  }
}

// ── Payments ────────────────────────────────────────────────────────────────

export type PspPaymentResult = {
  ok: boolean
  /** PSP transaction id (goes into providerReference). */
  id: string | null
  status: string
  message: string | null
  raw: unknown
}

/** POST /pts/v2/payments with a Microform transient token. */
export async function authorizeWithTransientToken(
  creds: CybersourceCredentials,
  transientTokenJwt: string,
  order: {
    amount: number
    currency: string
    referenceCode: string
    email: string
    billing?: {
      line1: string
      line2?: string
      city: string
      state?: string
      postalCode: string
      country: string
    }
  },
  host = SANDBOX_HOST,
): Promise<PspPaymentResult> {
  const { status, data } = await cybsRequest<{
    id?: string
    status?: string
    errorInformation?: { message?: string }
  }>(creds, host, "POST", "/pts/v2/payments", {
    clientReferenceInformation: { code: order.referenceCode },
    processingInformation: { commerceIndicator: "internet", capture: true },
    orderInformation: {
      amountDetails: {
        totalAmount: order.amount.toFixed(2),
        currency: order.currency,
      },
      billTo: {
        email: order.email,
        ...(order.billing
          ? {
              address1: order.billing.line1,
              address2: order.billing.line2,
              locality: order.billing.city,
              administrativeArea: order.billing.state,
              postalCode: order.billing.postalCode,
              country: order.billing.country,
            }
          : {}),
      },
    },
    tokenInformation: { transientTokenJwt },
  })
  const body = data as { id?: string; status?: string; errorInformation?: { message?: string } }
  const ok = status === 201 && (body.status === "AUTHORIZED" || body.status === "PENDING")
  return {
    ok,
    id: body.id ?? null,
    status: body.status ?? `HTTP_${status}`,
    message: body.errorInformation?.message ?? null,
    raw: data,
  }
}

/** POST /pts/v2/payments/{id}/captures — capture a previously authorized payment. */
export async function capturePayment(
  creds: CybersourceCredentials,
  paymentId: string,
  amount: number,
  currency: string,
  referenceCode: string,
  host = SANDBOX_HOST,
): Promise<PspPaymentResult> {
  const { status, data } = await cybsRequest<{
    id?: string
    status?: string
    errorInformation?: { message?: string }
  }>(creds, host, "POST", `/pts/v2/payments/${paymentId}/captures`, {
    clientReferenceInformation: { code: referenceCode },
    orderInformation: { amountDetails: { totalAmount: amount.toFixed(2), currency } },
  })
  const body = data as { id?: string; status?: string; errorInformation?: { message?: string } }
  const ok = status === 201 && (body.status === "PENDING" || body.status === "AUTHORIZED")
  return { ok, id: body.id ?? null, status: body.status ?? `HTTP_${status}`, message: body.errorInformation?.message ?? null, raw: data }
}

/** POST /pts/v2/payments/{id}/reversals — void an authorization. */
export async function voidPayment(
  creds: CybersourceCredentials,
  paymentId: string,
  referenceCode: string,
  host = SANDBOX_HOST,
): Promise<PspPaymentResult> {
  const { status, data } = await cybsRequest<{
    id?: string
    status?: string
    errorInformation?: { message?: string }
  }>(creds, host, "POST", `/pts/v2/payments/${paymentId}/reversals`, {
    clientReferenceInformation: { code: referenceCode },
  })
  const body = data as { id?: string; status?: string; errorInformation?: { message?: string } }
  const ok = status === 201 && body.status === "PENDING"
  return { ok, id: body.id ?? null, status: body.status ?? `HTTP_${status}`, message: body.errorInformation?.message ?? null, raw: data }
}

export class PspError extends Error {
  readonly status: number
  readonly data: unknown
  constructor(message: string, status: number, data: unknown) {
    super(message)
    this.name = "PspError"
    this.status = status
    this.data = data
  }
}

/** POST /pts/v2/payments/{id}/refunds — full refund of an authorized payment. */
export async function refundPayment(
  creds: CybersourceCredentials,
  paymentId: string,
  amount: number,
  currency: string,
  referenceCode: string,
  host = SANDBOX_HOST,
): Promise<PspPaymentResult> {
  const { status, data } = await cybsRequest<{
    id?: string
    status?: string
    errorInformation?: { message?: string }
  }>(creds, host, "POST", `/pts/v2/payments/${paymentId}/refunds`, {
    clientReferenceInformation: { code: referenceCode },
    orderInformation: {
      amountDetails: { totalAmount: amount.toFixed(2), currency },
    },
  })
  const body = data as { id?: string; status?: string; errorInformation?: { message?: string } }
  const ok = status === 201 && (body.status === "PENDING" || body.status === "AUTHORIZED")
  return {
    ok,
    id: body.id ?? null,
    status: body.status ?? `HTTP_${status}`,
    message: body.errorInformation?.message ?? null,
    raw: data,
  }
}

// keep randomBytes import used (token entropy for reference codes)
export function newReferenceCode(): string {
  return `ch_${randomBytes(8).toString("hex")}`
}

export { PROD_HOST, SANDBOX_HOST }
