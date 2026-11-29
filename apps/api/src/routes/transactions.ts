import { randomBytes } from "node:crypto"

import { zValidator } from "@hono/zod-validator"
import { and, desc, eq, gte, ilike, inArray, or, sql, type SQL } from "drizzle-orm"
import { Hono, type Context } from "hono"
import type { StatusCode } from "hono/utils/http-status"
import { z } from "zod"

import type { AuthContext } from "@workspace/auth"
import { db } from "../db"
import {
  checkoutSessions,
  memberships,
  paymentMethodEnum,
  transactionStatusEnum,
  transactions,
} from "../db/schema"
import { withIdempotency } from "../lib/idempotency"
import {
  activeOrgFromCookie,
  resolveOrgId,
  userOrgsSubquery,
} from "../lib/org"

export { activeOrgFromCookie, resolveOrgId } from "../lib/org"
import { createApproval } from "../lib/approvals"
import { audit } from "../lib/audit"
import { fireWebhooks } from "../lib/webhooks"
import { getPspConnection } from "../psp"
import { capturePayment, voidPayment, type CybersourceCredentials } from "../psp/cybersource"

const idParamSchema = z.object({
  id: z.uuid(),
})

const listQuerySchema = z.object({
  status: z.enum(transactionStatusEnum.enumValues).optional(),
  currency: z
    .string()
    .length(3)
    .transform((value) => value.toUpperCase())
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  /** Free-text search over customer email and description. */
  q: z.string().max(100).optional(),
  /** `csv` returns a CSV export (same filters) instead of JSON. */
  format: z.enum(["json", "csv"]).default("json"),
})

const transactionInsertSchema = z.object({
  amount: z.number().positive().max(999_999_999.99),
  currency: z
    .string()
    .length(3)
    .transform((value) => value.toUpperCase())
    .default("USD"),
  status: z.enum(transactionStatusEnum.enumValues).default("pending"),
  paymentMethod: z.enum(paymentMethodEnum.enumValues),
  customerEmail: z.email(),
  description: z.string().max(2000).optional(),
  providerReference: z.string().max(255).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  /** Which org to create in. Session users may pick any org they belong to;
   * API keys are always scoped to their own org (this field is ignored). */
  orgId: z.uuid().optional(),
})

const transactionUpdateSchema = transactionInsertSchema.partial()

/** Refund body: optional partial amount (defaults to the remaining refundable amount). */
const refundSchema = z.object({
  amount: z.number().positive().max(999_999_999.99).optional(),
})

type Ctx = { Variables: AuthContext }

/** Like orgCondition, but scoped to the active org when the cookie is set. */
export async function scopedOrgCondition(c: Context<Ctx>): Promise<SQL | undefined> {
  const apiKey = c.get("apiKey")
  const user = c.get("user")
  if (apiKey) return eq(transactions.orgId, apiKey.orgId)
  if (user) {
    const active = await activeOrgFromCookie(c, user.id)
    if (active) return eq(transactions.orgId, active)
    return inArray(transactions.orgId, userOrgsSubquery(user.id))
  }
  return undefined
}

export const transactionsRoute = new Hono<Ctx>()
  // LIST transactions (scoped to the caller's org(s)); paginated via limit/offset
  .get("/", zValidator("query", listQuerySchema), async (c) => {
    const { status, currency, limit, offset, q, format } = c.req.valid("query")
    const scope = await scopedOrgCondition(c)
    const conditions = [
      scope,
      status ? eq(transactions.status, status) : undefined,
      currency ? eq(transactions.currency, currency) : undefined,
      q
        ? or(
            ilike(transactions.customerEmail, `%${q}%`),
            ilike(transactions.description, `%${q}%`),
          )
        : undefined,
    ].filter((condition): condition is SQL => condition !== undefined)
    const rows = await db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .orderBy(desc(transactions.createdAt))
      .limit(limit)
      .offset(offset)
    const [total] = await db
      .select({ count: sql<number>`count(*)` })
      .from(transactions)
      .where(and(...conditions))
    if (format === "csv") {
      const header = "id,created_at,status,amount,currency,payment_method,customer_email,description,provider_reference\n"
      const esc = (v: string | number | null) => {
        const s = v === null ? "" : String(v)
        // CSV formula-injection guard: neutralize leading = + - @ (and tab/CR)
        const dangerous = /^[=+\-@\t\r]/.test(s)
        const needsQuoting = dangerous || /[",\n]/.test(s)
        const out = dangerous ? `'${s}` : s
        return needsQuoting ? `"${out.replace(/"/g, '""')}"` : out
      }
      const body = rows
        .map((r) =>
          [
            r.id,
            r.createdAt.toISOString(),
            r.status,
            r.amount,
            r.currency,
            r.paymentMethod,
            r.customerEmail,
            r.description,
            r.providerReference,
          ]
            .map(esc)
            .join(","),
        )
        .join("\n")
      return new Response(header + body + "\n", {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="transactions-${new Date().toISOString().slice(0, 10)}.csv"`,
        },
      })
    }
    return c.json({ data: rows, count: Number(total?.count ?? rows.length), limit, offset })
  })
  // STATS for the dashboard overview (org-scoped): counts/amounts by status+currency, 30-day series
  .get("/stats", zValidator("query", z.object({ days: z.coerce.number().int().min(1).max(365).default(30) })), async (c) => {
    const { days } = c.req.valid("query")
    const scope = await scopedOrgCondition(c)
    const conditions = [scope].filter(
      (condition): condition is SQL => condition !== undefined,
    )
    const byStatusRows = await db
      .select({
        status: transactions.status,
        currency: transactions.currency,
        count: sql<number>`count(*)::int`,
        amount: sql<string>`sum(${transactions.amount})`,
      })
      .from(transactions)
      .where(and(...conditions))
      .groupBy(transactions.status, transactions.currency)
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    const seriesRows = await db
      .select({
        day: sql<string>`to_char(${transactions.createdAt}, 'YYYY-MM-DD')`,
        status: transactions.status,
        currency: transactions.currency,
        count: sql<number>`count(*)::int`,
        amount: sql<string>`sum(${transactions.amount})`,
      })
      .from(transactions)
      .where(and(...conditions, gte(transactions.createdAt, since)))
      .groupBy(sql`to_char(${transactions.createdAt}, 'YYYY-MM-DD')`, transactions.status, transactions.currency)
    const byStatus: Record<string, { count: number; volume: Record<string, number> }> = {}
    for (const row of byStatusRows) {
      const entry = (byStatus[row.status] ??= { count: 0, volume: {} })
      entry.count += Number(row.count)
      entry.volume[row.currency] = (entry.volume[row.currency] ?? 0) + Number(row.amount)
    }
    const seriesMap = new Map<string, { date: string; counts: Record<string, number>; volume: Record<string, number> }>()
    for (const row of seriesRows) {
      const entry = seriesMap.get(row.day) ?? { date: row.day, counts: {}, volume: {} }
      entry.counts[row.status] = (entry.counts[row.status] ?? 0) + Number(row.count)
      if (row.status === "succeeded") {
        entry.volume[row.currency] = (entry.volume[row.currency] ?? 0) + Number(row.amount)
      }
      seriesMap.set(row.day, entry)
    }
    const series = [...seriesMap.values()].sort((a, b) => a.date.localeCompare(b.date))
    return c.json({ data: { byStatus, series } })
  })
  // GET one transaction (must be in the caller's org scope)
  .get("/:id", zValidator("param", idParamSchema), async (c) => {
    const { id } = c.req.valid("param")
    const scope = await scopedOrgCondition(c)
    const conditions = [eq(transactions.id, id), scope].filter(
      (condition): condition is SQL => condition !== undefined,
    )
    const [row] = await db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .limit(1)
    if (!row) return c.json({ error: "Transaction not found" }, 404)
    return c.json({ data: row })
  })
  // CREATE a transaction in the caller's org (idempotent via Idempotency-Key)
  .post("/", zValidator("json", transactionInsertSchema), async (c) => {
    return withIdempotency(c, async () => {
    const body = c.req.valid("json")
    const { orgId, forbidden } = await resolveOrgId(c, body.orgId)
    if (forbidden) return c.json({ error: "You are not a member of that organization" }, 403)
    if (!orgId) return c.json({ error: "No organization for this account" }, 400)
    const { orgId: _ignored, ...values } = body
    const [created] = await db
      .insert(transactions)
      .values({ ...values, orgId })
      .returning()
    if (created) {
      await audit(c, "transaction.create", {
        orgId,
        resourceType: "transaction",
        resourceId: created.id,
        metadata: { amount: created.amount, currency: created.currency, customerEmail: created.customerEmail },
      })
    }
    return c.json({ data: created }, 201)
    })
  })
  // UPDATE a transaction (org-scoped)
  .patch(
    "/:id",
    zValidator("param", idParamSchema),
    zValidator("json", transactionUpdateSchema),
    async (c) => {
      const { id } = c.req.valid("param")
      const body = c.req.valid("json")
      const scope = await scopedOrgCondition(c)
      const conditions = [eq(transactions.id, id), scope].filter(
        (condition): condition is SQL => condition !== undefined,
      )
      const [updated] = await db
        .update(transactions)
        .set({ ...body, updatedAt: new Date() })
        .where(and(...conditions))
        .returning()
      if (!updated) return c.json({ error: "Transaction not found" }, 404)
      return c.json({ data: updated })
    },
  )
  // CREATE a hosted checkout session for a transaction (org-scoped, idempotent).
  // Returns the checkout session id (≠ transaction id) and the public pay URL.
  .post("/:id/checkout", zValidator("param", idParamSchema), async (c) => {
    return withIdempotency(c, async () => {
    const { id } = c.req.valid("param")
    const scope = await scopedOrgCondition(c)
    const conditions = [eq(transactions.id, id), scope].filter(
      (condition): condition is SQL => condition !== undefined,
    )
    const [tx] = await db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .limit(1)
    if (!tx) return c.json({ error: "Transaction not found" }, 404)

    const checkoutUrl = process.env.CHECKOUT_URL ?? "http://localhost:3003"
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000)
    const [session] = await db
      .insert(checkoutSessions)
      .values({ transactionId: tx.id, expiresAt })
      .returning()
    if (!session) return c.json({ error: "Failed to create checkout session" }, 500)
    return c.json(
      { data: { ...session, url: `${checkoutUrl}/pay/${session.id}` } },
      201,
    )
    })
  })
  // REFUND a succeeded transaction (org-scoped) — two-person rule: this only
  // CREATES a pending approval (see /api/approvals/:id/approve). The refund is
  // executed by an owner/admin approving it. Uses the org's Cybersource
  // connection at execution time when the charge has a PSP reference.
  .post("/:id/refund", zValidator("param", idParamSchema), async (c) => {
    const { id } = c.req.valid("param")
    // body is optional — empty body = full refund of the remaining amount
    const parsed = refundSchema.safeParse(await c.req.json().catch(() => ({})))
    if (!parsed.success) return c.json({ error: "Invalid refund body" }, 400)
    const { amount: requestedAmount } = parsed.data
    const scope = await scopedOrgCondition(c)
    const conditions = [eq(transactions.id, id), scope].filter(
      (condition): condition is SQL => condition !== undefined,
    )
    const [tx] = await db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .limit(1)
    if (!tx) return c.json({ error: "Transaction not found" }, 404)
    if (tx.status !== "succeeded") {
      return c.json(
        { error: `Only succeeded transactions can be refunded (current: ${tx.status})` },
        409,
      )
    }

    // partial refunds: total refunded so far lives in metadata.refundedAmount
    const priorMeta = (tx.metadata as Record<string, unknown> | null) ?? {}
    const alreadyRefunded = Number(priorMeta.refundedAmount ?? 0)
    const refundable = Number(tx.amount) - alreadyRefunded
    const refundAmount = requestedAmount ?? refundable
    if (refundAmount <= 0 || refundAmount > refundable + 1e-9) {
      return c.json(
        { error: `Refund amount must be > 0 and ≤ ${refundable.toFixed(2)} ${tx.currency} (already refunded ${alreadyRefunded.toFixed(2)})` },
        409,
      )
    }

    const approval = await createApproval(c, {
      orgId: tx.orgId!,
      kind: "refund",
      transactionId: tx.id,
      amount: refundAmount,
      currency: tx.currency,
    })
    await audit(c, "approval.request", {
      orgId: tx.orgId!,
      resourceType: "approval",
      resourceId: approval.id,
      metadata: { kind: "refund", transactionId: tx.id, amount: refundAmount, currency: tx.currency },
    })
    return c.json({ data: { approval, transaction: tx } }, 202)
  })
  // CAPTURE an authorized (requires_capture) transaction → succeeded
  .post("/:id/capture", zValidator("param", idParamSchema), async (c) => {
    const { id } = c.req.valid("param")
    const scope = await scopedOrgCondition(c)
    const conditions = [eq(transactions.id, id), scope].filter(
      (condition): condition is SQL => condition !== undefined,
    )
    const [tx] = await db.select().from(transactions).where(and(...conditions)).limit(1)
    if (!tx) return c.json({ error: "Transaction not found" }, 404)
    if (tx.status !== "requires_capture") {
      return c.json(
        { error: `Only authorized transactions can be captured (current: ${tx.status})` },
        409,
      )
    }
    // real PSP reference → PSP capture; local test ref → just flip status
    if (tx.providerReference && !tx.providerReference.startsWith("ch_")) {
      const psp = await getPspConnection(tx.orgId, "cybersource")
      if (psp) {
        const r = await capturePayment(
          psp.credentials as unknown as CybersourceCredentials,
          tx.providerReference,
          Number(tx.amount),
          tx.currency || "USD",
          `capture_${tx.id.slice(0, 8)}`,
        )
        if (!r.ok) {
          return c.json({ error: r.message ?? `PSP capture failed (${r.status})` }, 502)
        }
      }
    }
    const [updated] = await db
      .update(transactions)
      .set({ status: "succeeded", updatedAt: new Date() })
      .where(eq(transactions.id, id))
      .returning()
    if (!updated) return c.json({ error: "Transaction not found" }, 404)
    fireWebhooks(tx.orgId, "payment.succeeded", updated)
    await audit(c, "transaction.capture", {
      orgId: tx.orgId,
      resourceType: "transaction",
      resourceId: tx.id,
      metadata: { amount: tx.amount, currency: tx.currency },
    })
    return c.json({ data: updated })
  })
  // VOID an authorized or pending transaction → canceled
  .post("/:id/void", zValidator("param", idParamSchema), async (c) => {
    const { id } = c.req.valid("param")
    const scope = await scopedOrgCondition(c)
    const conditions = [eq(transactions.id, id), scope].filter(
      (condition): condition is SQL => condition !== undefined,
    )
    const [tx] = await db.select().from(transactions).where(and(...conditions)).limit(1)
    if (!tx) return c.json({ error: "Transaction not found" }, 404)
    if (tx.status !== "requires_capture" && tx.status !== "pending") {
      return c.json(
        { error: `Only authorized/pending transactions can be voided (current: ${tx.status})` },
        409,
      )
    }
    if (tx.providerReference && !tx.providerReference.startsWith("ch_")) {
      const psp = await getPspConnection(tx.orgId, "cybersource")
      if (psp) {
        const r = await voidPayment(
          psp.credentials as unknown as CybersourceCredentials,
          tx.providerReference,
          `void_${tx.id.slice(0, 8)}`,
        )
        if (!r.ok) {
          return c.json({ error: r.message ?? `PSP void failed (${r.status})` }, 502)
        }
      }
    }
    const [updated] = await db
      .update(transactions)
      .set({ status: "canceled", updatedAt: new Date() })
      .where(eq(transactions.id, id))
      .returning()
    if (!updated) return c.json({ error: "Transaction not found" }, 404)
    await audit(c, "transaction.void", {
      orgId: tx.orgId,
      resourceType: "transaction",
      resourceId: tx.id,
    })
    return c.json({ data: updated })
  })
  // DELETE a transaction (org-scoped)
  .delete("/:id", zValidator("param", idParamSchema), async (c) => {
    const { id } = c.req.valid("param")
    const scope = await scopedOrgCondition(c)
    const conditions = [eq(transactions.id, id), scope].filter(
      (condition): condition is SQL => condition !== undefined,
    )
    const [deleted] = await db
      .delete(transactions)
      .where(and(...conditions))
      .returning({ id: transactions.id })
    if (!deleted) return c.json({ error: "Transaction not found" }, 404)
    await audit(c, "transaction.delete", { resourceType: "transaction", resourceId: deleted.id })
    return c.json({ data: deleted })
  })
