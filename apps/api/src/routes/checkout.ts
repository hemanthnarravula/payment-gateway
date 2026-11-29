import { zValidator } from "@hono/zod-validator"
import { and, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm"
import { Hono, type Context } from "hono"
import { randomBytes } from "node:crypto"
import { z } from "zod"

import { logAudit, type AuthContext } from "@workspace/auth"

import { organizations } from "@workspace/auth"

import { db } from "../db"
import {
  checkoutSessions,
  memberships,
  paymentMethodEnum,
  paymentMethods,
  transactionStatusEnum,
  transactions,
} from "../db/schema"
import { activeOrgFromCookie, resolveOrgId, userOrgsSubquery } from "../lib/org"
import { audit } from "../lib/audit"
import { withIdempotency } from "../lib/idempotency"
import {
  checkRateLimit,
  clientIp,
  payAttemptKey,
  PAY_ATTEMPT_LIMIT,
  PAY_WINDOW_MS,
} from "../lib/rate-limit"
import { fireWebhooks } from "../lib/webhooks"
import { getActivePspConnection, getPspConnection } from "../psp"
import {
  authorizeWithTransientToken,
  createCaptureContext,
  type CybersourceCredentials,
} from "../psp/cybersource"

// ── Hosted checkout (public, no session/API key — the customer only has the link).
// Routes are keyed by the CHECKOUT SESSION id, not the transaction id. ──

// Checkout session ids are short public ids (cs_…); legacy uuids also accepted.
const idParamSchema = z.object({ id: z.string().min(8).max(64) })

/** Optional billing address (AVS) — stored in metadata.billing, sent to the PSP as billTo. */
const billingAddressSchema = z.object({
  line1: z.string().min(1).max(255),
  line2: z.string().max(255).optional(),
  city: z.string().min(1).max(100),
  state: z.string().max(100).optional(),
  postalCode: z.string().min(1).max(20),
  country: z.string().length(2).transform((v) => v.toUpperCase()),
})

const cardSchema = z.object({
  name: z.string().min(1).max(255),
  billing: billingAddressSchema.optional(),
  number: z
    .string()
    .transform((v) => v.replace(/\s/g, ""))
    .pipe(z.string().regex(/^\d{12,19}$/, "Invalid card number")),
  expMonth: z.number().int().min(1).max(12),
  expYear: z.number().int().min(2000).max(2100),
  cvc: z.string().regex(/^\d{3,4}$/, "Invalid CVC"),
})

const paySchema = z.union([
  z.object({ card: cardSchema }),
  z.object({
    transientToken: z.string().min(10),
    billing: billingAddressSchema.optional(),
  }),
  /** Wallet payment (Apple Pay / Google Pay) — allowed on card sessions too. */
  z.object({ wallet: z.enum(["apple_pay", "google_pay"]) }),
  /** Charge a previously saved payment method of this customer. */
  z.object({ paymentMethodId: z.uuid() }),
])

function luhn(num: string): boolean {
  let sum = 0
  let double = false
  for (let i = num.length - 1; i >= 0; i--) {
    let d = Number(num[i])
    if (double) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
    double = !double
  }
  return sum % 10 === 0
}

function detectBrand(num: string): string {
  if (/^4/.test(num)) return "visa"
  if (/^(5[1-5]|2[2-7])/.test(num)) return "mastercard"
  if (/^3[47]/.test(num)) return "amex"
  if (/^6/.test(num)) return "discover"
  return "card"
}

/** Append the checkout session id to a merchant redirect URL (Stripe-style). */
export function withSessionId(url: string, sessionId: string): string {
  try {
    const u = new URL(url)
    u.searchParams.set("session_id", sessionId)
    return u.toString()
  } catch {
    return url
  }
}

/** Mark the session's transaction expired (once) and fire the webhook. */
async function expireSession(row: { session: typeof checkoutSessions.$inferSelect; tx: typeof transactions.$inferSelect }): Promise<void> {
  if (row.tx.status === "pending" || row.tx.status === "processing") {
    const [updated] = await db
      .update(transactions)
      .set({ status: "expired", updatedAt: new Date() })
      .where(eq(transactions.id, row.tx.id))
      .returning()
    if (updated) {
      fireWebhooks(row.tx.orgId, "checkout.session.expired", updated)
      await logAudit(db, {
        orgId: row.tx.orgId,
        action: "checkout.session.expired",
        resourceType: "checkout_session",
        resourceId: row.session.id,
      })
    }
  }
}

function isExpired(expMonth: number, expYear: number): boolean {
  const now = new Date()
  const endOfMonth = new Date(expYear, expMonth, 0, 23, 59, 59)
  return endOfMonth < now
}

// Test cards: 4242… succeeds, 4000 0000 0000 0002 is declined.
const TEST_DECLINE = "4000000000000002"

// Stripe-style: create a checkout session directly with the amount/customer —
// the transaction is created as part of the session, not beforehand.
const createSessionSchema = z.object({
  amount: z.number().positive().max(999_999_999.99),
  currency: z
    .string()
    .length(3)
    .transform((value) => value.toUpperCase())
    .default("USD"),
  customerEmail: z.email(),
  description: z.string().max(2000).optional(),
  paymentMethod: z.enum(paymentMethodEnum.enumValues).default("card"),
  metadata: z.record(z.string(), z.unknown()).optional(),
  /** "manual" = authorize only; capture later via POST /api/transactions/:id/capture. */
  capture: z.enum(["auto", "manual"]).default("auto"),
  /** Optional merchant URLs: the customer's browser is redirected to successUrl after
   * a successful payment (with ?session_id=<id> appended), cancelUrl on cancel/expired. */
  successUrl: z.url().max(2048).optional(),
  cancelUrl: z.url().max(2048).optional(),
  /** Org to create the transaction in (session users: any org they belong to). */
  orgId: z.uuid().optional(),
})

const sessionsQuerySchema = z.object({
  status: z.enum(transactionStatusEnum.enumValues).optional(),
  q: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
})

/** Protected routes — mounted after `createRequireAnyAuth` in app.ts. */
export const checkoutProtectedRoute = new Hono<{ Variables: AuthContext }>()
  // List checkout sessions of the caller's org(s), newest first (with their transaction)
  .get("/sessions", zValidator("query", sessionsQuerySchema), async (c) => {
    const apiKey = c.get("apiKey")
    const user = c.get("user")
    if (!apiKey && !user) return c.json({ error: "Unauthorized" }, 401)
    const { status, q, limit, offset } = c.req.valid("query")

    let orgScope: SQL | undefined
    if (apiKey) {
      orgScope = eq(transactions.orgId, apiKey.orgId)
    } else if (user) {
      const active = await activeOrgFromCookie(c, user.id)
      orgScope = active
        ? eq(transactions.orgId, active)
        : inArray(transactions.orgId, userOrgsSubquery(user.id))
    }

    const checkoutUrl = process.env.CHECKOUT_URL ?? "http://localhost:3003"
    const conditions: SQL[] = []
    if (orgScope) conditions.push(orgScope)
    if (status) conditions.push(eq(transactions.status, status))
    if (q) {
      conditions.push(
        or(
          ilike(transactions.customerEmail, `%${q}%`),
          ilike(transactions.description, `%${q}%`),
          ilike(checkoutSessions.id, `%${q}%`),
        ) as SQL,
      )
    }
    const rows = await db
      .select({
        session: checkoutSessions,
        tx: transactions,
      })
      .from(checkoutSessions)
      .innerJoin(transactions, eq(checkoutSessions.transactionId, transactions.id))
      .where(and(...conditions))
      .orderBy(desc(checkoutSessions.createdAt))
      .limit(limit)
      .offset(offset)
    const [total] = await db
      .select({ count: sql<number>`count(*)` })
      .from(checkoutSessions)
      .innerJoin(transactions, eq(checkoutSessions.transactionId, transactions.id))
      .where(and(...conditions))
    return c.json({
      data: rows.map(({ session, tx }) => ({
        id: session.id,
        transactionId: tx.id,
        url: `${checkoutUrl}/pay/${session.id}`,
        status: tx.status,
        amount: tx.amount,
        currency: tx.currency,
        customerEmail: tx.customerEmail,
        description: tx.description,
        paymentMethod: tx.paymentMethod,
        successUrl: session.successUrl,
        cancelUrl: session.cancelUrl,
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
      })),
      count: Number(total?.count ?? rows.length),
      limit,
      offset,
    })
  })
  // Cancel a pending checkout session (marks the transaction canceled)
  .post("/sessions/:id/cancel", async (c) => {
    const { id } = c.req.param()
    const apiKey = c.get("apiKey")
    const user = c.get("user")
    if (!apiKey && !user) return c.json({ error: "Unauthorized" }, 401)
    let orgScope: SQL | undefined
    if (apiKey) {
      orgScope = eq(transactions.orgId, apiKey.orgId)
    } else if (user) {
      const active = await activeOrgFromCookie(c, user.id)
      orgScope = active
        ? eq(transactions.orgId, active)
        : inArray(transactions.orgId, userOrgsSubquery(user.id))
    }
    const rows = await db
      .select({ session: checkoutSessions, tx: transactions })
      .from(checkoutSessions)
      .innerJoin(transactions, eq(checkoutSessions.transactionId, transactions.id))
      .where(and(eq(checkoutSessions.id, id), orgScope as SQL))
      .limit(1)
    const row = rows[0]
    if (!row) return c.json({ error: "Checkout session not found" }, 404)
    if (row.tx.status !== "pending") {
      return c.json({ error: `Only pending sessions can be canceled (current: ${row.tx.status})` }, 409)
    }
    await audit(c, "checkout.session.cancel", {
      orgId: row.tx.orgId,
      resourceType: "checkout_session",
      resourceId: row.session.id,
    })
    const [updated] = await db
      .update(transactions)
      .set({ status: "canceled", updatedAt: new Date() })
      .where(eq(transactions.id, row.tx.id))
      .returning()
    return c.json({ data: { id: row.session.id, status: updated?.status ?? "canceled" } })
  })
  .post("/sessions", zValidator("json", createSessionSchema), (c) =>
    withIdempotency(c, () => handleCreateSession(c)))

async function handleCreateSession(c: Context<any>): Promise<Response> {
    const body = (c.req.valid as any)("json") as z.infer<typeof createSessionSchema>
    const { orgId, forbidden } = await resolveOrgId(c, body.orgId)
    if (forbidden) return c.json({ error: "You are not a member of that organization" }, 403)
    if (!orgId) return c.json({ error: "No organization for this account" }, 400)

    const { orgId: _ignored, capture, ...values } = body
    const [tx] = await db
      .insert(transactions)
      .values({
        ...values,
        orgId,
        metadata: { ...(values.metadata ?? {}), captureMode: capture },
      })
      .returning()
    if (!tx) return c.json({ error: "Failed to create transaction" }, 500)

    const checkoutUrl = process.env.CHECKOUT_URL ?? "http://localhost:3003"
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)
    const [session] = await db
      .insert(checkoutSessions)
      .values({
        transactionId: tx.id,
        expiresAt,
        successUrl: body.successUrl ?? null,
        cancelUrl: body.cancelUrl ?? null,
      })
      .returning()
    if (!session) return c.json({ error: "Failed to create checkout session" }, 500)
    await audit(c, "checkout.session.create", {
      orgId,
      resourceType: "checkout_session",
      resourceId: session.id,
      metadata: { amount: tx.amount, currency: tx.currency, customerEmail: tx.customerEmail },
    })

    return c.json(
      {
        data: {
          id: session.id,
          transactionId: tx.id,
          url: `${checkoutUrl}/pay/${session.id}`,
          amount: tx.amount,
          currency: tx.currency,
          status: tx.status,
          paymentMethod: tx.paymentMethod,
          customerEmail: tx.customerEmail,
          createdAt: session.createdAt,
          expiresAt: session.expiresAt,
        },
      },
      201,
    )
}

/** Resolve a checkout session id to its transaction, or null. */
async function resolveSession(id: string) {
  const [row] = await db
    .select({
      session: checkoutSessions,
      tx: transactions,
    })
    .from(checkoutSessions)
    .innerJoin(transactions, eq(checkoutSessions.transactionId, transactions.id))
    .where(eq(checkoutSessions.id, id))
    .limit(1)
  return row ?? null
}

export const checkoutRoute = new Hono()
  // Public payload for the hosted checkout page, keyed by checkout session id
  .get("/:id", zValidator("param", idParamSchema), async (c) => {
    const { id } = c.req.valid("param")
    // light per-IP limit so session ids can't be enumerated at speed
    const ip = clientIp(c)
    const rl = checkRateLimit(`checkout-get:${ip}`, 100, 10 * 60 * 1000)
    if (!rl.allowed) {
      return c.json({ error: "Too many requests — try again later" }, 429, {
        "Retry-After": String(rl.retryAfter),
      })
    }
    const row = await resolveSession(id)
    if (!row) return c.json({ error: "Checkout session not found" }, 404)
    if (row.session.expiresAt < new Date()) {
      await expireSession(row)
      return c.json(
        { error: "Checkout session expired", cancelUrl: row.session.cancelUrl },
        410,
      )
    }
    const tx = row.tx
    // Merchant branding for the hosted page (name / logo / accent color)
    const [org] = await db
      .select({
        name: organizations.name,
        logoUrl: organizations.logoUrl,
        accentColor: organizations.accentColor,
      })
      .from(organizations)
      .where(eq(organizations.id, tx.orgId!))
      .limit(1)
    return c.json({
      data: {
        id: row.session.id,
        transactionId: tx.id,
        amount: tx.amount,
        currency: tx.currency,
        status: tx.status,
        paymentMethod: tx.paymentMethod,
        customerEmail: tx.customerEmail,
        description: tx.description,
        providerReference: tx.providerReference,
        metadata: tx.metadata,
        expiresAt: row.session.expiresAt,
        createdAt: row.session.createdAt,
        successUrl: row.session.successUrl,
        cancelUrl: row.session.cancelUrl,
        testMode: (await getActivePspConnection(tx.orgId))?.mode === "test",
        brand: org
          ? { name: org.name, logoUrl: org.logoUrl, accentColor: org.accentColor }
          : null,
      },
    })
  })
  // Saved payment methods for this customer email on this session's org.
  // Returns only display fields — never the PSP token. Email must match the
  // session's customer (checked below) so it can't be used to enumerate.
  .get(
    "/:id/methods",
    zValidator("param", idParamSchema),
    zValidator("query", z.object({ email: z.email() })),
    async (c) => {
      const { id } = c.req.valid("param")
      const { email } = c.req.valid("query")
      const ip = clientIp(c)
      const rl = checkRateLimit(`checkout-methods:${ip}`, 60, 10 * 60 * 1000)
      if (!rl.allowed) {
        return c.json({ error: "Too many requests — try again later" }, 429, {
          "Retry-After": String(rl.retryAfter),
        })
      }
      const row = await resolveSession(id)
      if (!row) return c.json({ error: "Checkout session not found" }, 404)
      if (row.session.expiresAt < new Date()) return c.json({ error: "Checkout session expired" }, 410)
      if (row.tx.customerEmail.toLowerCase() !== email.toLowerCase()) {
        return c.json({ data: [] })
      }
      const rows = await db
        .select({
          id: paymentMethods.id,
          brand: paymentMethods.brand,
          last4: paymentMethods.last4,
          createdAt: paymentMethods.createdAt,
        })
        .from(paymentMethods)
        .where(
          and(
            eq(paymentMethods.orgId, row.tx.orgId!),
            eq(paymentMethods.customerEmail, email.toLowerCase()),
          ),
        )
        .orderBy(desc(paymentMethods.createdAt))
        .limit(20)
      return c.json({ data: rows })
    },
  )

// Flex Microform: create a Cybersource capture context for this session's org.
  // Public (session id is the secret); 501 if the org has no Cybersource connection.
  .post("/:id/flex-context", zValidator("param", idParamSchema), async (c) => {
    const { id } = c.req.valid("param")
    const row = await resolveSession(id)
    if (!row) return c.json({ error: "Checkout session not found" }, 404)
    if (row.session.expiresAt < new Date()) {
      await expireSession(row)
      return c.json({ error: "Checkout session expired" }, 410)
    }
    const conn = await getPspConnection(row.tx.orgId, "cybersource")
    if (!conn) {
      return c.json(
        { error: "No Cybersource PSP connection configured for this organization" },
        501,
      )
    }
    const origins = (process.env.CHECKOUT_ORIGINS ?? "http://localhost:3003")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    try {
      const ctx = await createCaptureContext(
        conn.credentials as unknown as CybersourceCredentials,
        origins,
      )
      return c.json({ data: { ...ctx, connectionId: conn.id } })
    } catch (err) {
      const status = err instanceof Error && "status" in err ? (err as { status: number }).status : 502
      return c.json(
        { error: err instanceof Error ? err.message : "PSP error" },
        status as 500 | 501 | 502,
      )
    }
  })
  // Charge the transaction behind this checkout session:
  // { transientToken } → Cybersource Flex Microform token; { card } → demo processor
  .post(
    "/:id/pay",
    zValidator("param", idParamSchema),
    zValidator("json", paySchema),
    (c) => withIdempotency(c, () => handlePay(c)),
  )

async function handlePay(c: Context<any>): Promise<Response> {
      const { id } = (c.req.valid as any)("param") as { id: string }
      const body = (c.req.valid as any)("json") as z.infer<typeof paySchema>

      // brute-force protection on the public pay endpoint: N attempts per session per IP
      const ip = clientIp(c)
      const rl = checkRateLimit(payAttemptKey(id, ip), PAY_ATTEMPT_LIMIT, PAY_WINDOW_MS)
      if (!rl.allowed) {
        return c.json(
          { error: "Too many payment attempts — try again later" },
          429,
          {
            "Retry-After": String(rl.retryAfter),
            "X-RateLimit-Limit": String(rl.limit),
            "X-RateLimit-Remaining": "0",
          },
        )
      }

      const row = await resolveSession(id)
      if (!row) return c.json({ error: "Checkout session not found" }, 404)
      if (row.session.expiresAt < new Date()) {
        await expireSession(row)
        return c.json({ error: "Checkout session expired" }, 410)
      }
      const tx = row.tx
      if (tx.status === "succeeded" || tx.status === "refunded" || tx.status === "requires_capture") {
        return c.json({ error: `Transaction is already ${tx.status}` }, 409)
      }
      // Which instrument is being used, and is it allowed for this transaction?
      if ("card" in body || "transientToken" in body) {
        if (tx.paymentMethod !== "card") {
          return c.json({ error: "This transaction is not payable by card" }, 409)
        }
      }
      if ("wallet" in body && tx.paymentMethod !== "card" && tx.paymentMethod !== body.wallet) {
        return c.json({ error: `This transaction is not payable by ${body.wallet}` }, 409)
      }
      // Saved payment method: must belong to this org and this customer
      let savedMethod: typeof paymentMethods.$inferSelect | null = null
      if ("paymentMethodId" in body) {
        const [pm] = await db
          .select()
          .from(paymentMethods)
          .where(
            and(
              eq(paymentMethods.id, body.paymentMethodId),
              eq(paymentMethods.orgId, tx.orgId!),
            ),
          )
          .limit(1)
        if (!pm) return c.json({ error: "Saved payment method not found" }, 404)
        if (pm.customerEmail.toLowerCase() !== tx.customerEmail.toLowerCase()) {
          return c.json(
            { error: "Saved payment method does not belong to this customer" },
            409,
          )
        }
        savedMethod = pm
      }

      const psp = await getActivePspConnection(tx.orgId)
      const pspMeta = psp
        ? { psp: { provider: psp.provider, mode: psp.mode, connectionId: psp.id } }
        : {}

      // ── Path A: Flex Microform transient token → real Cybersource authorization ──
      if ("transientToken" in body) {
        const conn = await getPspConnection(tx.orgId, "cybersource")
        if (!conn) {
          return c.json(
            { error: "No Cybersource PSP connection configured for this organization" },
            501,
          )
        }
        let result
        try {
          result = await authorizeWithTransientToken(
            conn.credentials as unknown as CybersourceCredentials,
            body.transientToken,
            {
              amount: tx.amount,
              currency: tx.currency || "USD",
              referenceCode: `tx_${tx.id.slice(0, 8)}`,
              email: tx.customerEmail,
              billing: "billing" in body ? body.billing : undefined,
            },
          )
        } catch (err) {
          const status =
            err instanceof Error && "status" in err ? (err as { status: number }).status : 502
          return c.json(
            { error: err instanceof Error ? err.message : "PSP error" },
            status as 500 | 501 | 502,
          )
        }
        const captureMode = ((tx.metadata as Record<string, unknown> | null)?.captureMode as string) ?? "auto"
        const status = (result.ok ? (captureMode === "manual" ? "requires_capture" : "succeeded") : "failed") as (typeof transactionStatusEnum.enumValues)[number]
        const metadata = {
          ...((tx.metadata as Record<string, unknown> | null) ?? {}),
          ...("billing" in body && body.billing ? { billing: body.billing } : {}),
          psp: { provider: "cybersource", mode: conn.mode, connectionId: conn.id, status: result.status },
        }
        const [updated] = await db
          .update(transactions)
          .set({
            status,
            providerReference: result.id,
            metadata,
            updatedAt: new Date(),
          })
          .where(eq(transactions.id, tx.id))
          .returning()
        if (!updated) return c.json({ error: "Transaction not found" }, 404)
        fireWebhooks(tx.orgId, result.ok ? "payment.succeeded" : "payment.failed", updated)
        if (!result.ok) {
          return c.json(
            {
              error: result.message ?? `Card declined by PSP (${result.status})`,
              data: { id: row.session.id, transactionId: tx.id, status, providerReference: result.id },
            },
            402,
          )
        }
        return c.json({
          data: {
            id: row.session.id,
            transactionId: updated.id,
            status: updated.status,
            providerReference: updated.providerReference,
            metadata: updated.metadata,
          },
        })
      }

      // ── Path B: wallet (Apple Pay / Google Pay) or saved payment method.
      // Test-mode tokenized payments settle immediately (like the demo card path).
      if ("wallet" in body || savedMethod) {
        const captureMode =
          ((tx.metadata as Record<string, unknown> | null)?.captureMode as string) ?? "auto"
        const status = (
          captureMode === "manual" ? "requires_capture" : "succeeded"
        ) as (typeof transactionStatusEnum.enumValues)[number]
        const providerReference = `ch_${randomBytes(12).toString("hex")}`
        const metadata = {
          ...((tx.metadata as Record<string, unknown> | null) ?? {}),
          ...("wallet" in body
            ? { wallet: { type: body.wallet } }
            : {
                card: {
                  brand: savedMethod!.brand ?? "card",
                  last4: savedMethod!.last4 ?? "****",
                },
              }),
          ...pspMeta,
        }
        const [updated] = await db
          .update(transactions)
          .set({
            status,
            providerReference,
            metadata,
            paymentMethod: "wallet" in body ? body.wallet : tx.paymentMethod,
            updatedAt: new Date(),
          })
          .where(eq(transactions.id, tx.id))
          .returning()
        if (!updated) return c.json({ error: "Transaction not found" }, 404)
        const eventType =
          status === "requires_capture" ? "payment.authorized" : "payment.succeeded"
        fireWebhooks(tx.orgId, eventType, updated)
        await audit(c, eventType, {
          orgId: tx.orgId,
          resourceType: "transaction",
          resourceId: tx.id,
          metadata: { amount: tx.amount, currency: tx.currency, sessionId: row.session.id },
        })
        return c.json({
          data: {
            id: row.session.id,
            transactionId: updated.id,
            status: updated.status,
            providerReference: updated.providerReference,
            metadata: updated.metadata,
          },
        })
      }

      // ── Path C: raw card (demo processor, test cards) ──
      if (!("card" in body)) return c.json({ error: "Invalid payment instrument" }, 400)
      const card = body.card
      if (!luhn(card.number)) {
        return c.json({ error: "Card number failed validation" }, 402)
      }
      if (isExpired(card.expMonth, card.expYear)) {
        return c.json({ error: "Card is expired" }, 402)
      }

      const declined = card.number === TEST_DECLINE
      const providerReference = declined ? null : `ch_${randomBytes(12).toString("hex")}`
      const captureMode = ((tx.metadata as Record<string, unknown> | null)?.captureMode as string) ?? "auto"
      const status = (declined ? "failed" : captureMode === "manual" ? "requires_capture" : "succeeded") as (typeof transactionStatusEnum.enumValues)[number]
      const metadata = {
        ...((tx.metadata as Record<string, unknown> | null) ?? {}),
        card: {
          brand: detectBrand(card.number),
          last4: card.number.slice(-4),
          name: card.name,
        },
        ...(card.billing ? { billing: card.billing } : {}),
        ...pspMeta,
      }

      const [updated] = await db
        .update(transactions)
        .set({ status, providerReference, metadata, updatedAt: new Date() })
        .where(eq(transactions.id, tx.id))
        .returning()
      if (!updated) return c.json({ error: "Transaction not found" }, 404)
      const eventType = declined
        ? "payment.failed"
        : status === "requires_capture"
          ? "payment.authorized"
          : "payment.succeeded"
      fireWebhooks(tx.orgId, eventType, updated)
      await audit(c, eventType, {
        orgId: tx.orgId,
        resourceType: "transaction",
        resourceId: tx.id,
        metadata: { amount: tx.amount, currency: tx.currency, sessionId: row.session.id },
      })

      if (declined) {
        return c.json(
          {
            error: "Your card was declined",
            data: {
              id: row.session.id,
              transactionId: tx.id,
              status,
              providerReference,
            },
          },
          402,
        )
      }
      return c.json({
        data: {
          id: row.session.id,
          transactionId: updated.id,
          status: updated.status,
          providerReference: updated.providerReference,
          metadata: updated.metadata,
          redirectUrl: row.session.successUrl
            ? withSessionId(row.session.successUrl, row.session.id)
            : null,
        },
      })
}
