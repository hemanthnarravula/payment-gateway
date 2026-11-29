import { randomBytes } from "node:crypto"

import { zValidator } from "@hono/zod-validator"
import { and, desc, eq, inArray, sql } from "drizzle-orm"
import { Hono, type Context } from "hono"
import { z } from "zod"

import { memberships, type AuthContext } from "@workspace/auth"

import { db } from "../db"
import {
  disputeStatusEnum,
  disputes,
  payouts,
  paymentMethods,
  transactions,
} from "../db/schema"
import { createApproval } from "../lib/approvals"
import { audit } from "../lib/audit"
import { availableBalance } from "../lib/money"
import { fireWebhooks } from "../lib/webhooks"

type Ctx = { Variables: AuthContext }

const orgQuery = z.object({ orgId: z.uuid() })

/**
 * Verify the caller may access `orgId`: an API key only its own org,
 * a session user any org they are a member of. Returns an error response
 * to send, or null when access is allowed.
 */
export async function orgAccessError(
  c: Context<Ctx>,
  orgId: string,
): Promise<Response | null> {
  const apiKey = c.get("apiKey")
  if (apiKey) {
    if (apiKey.orgId !== orgId) return c.json({ error: "Forbidden" }, 403)
    return null
  }
  const user = c.get("user")
  if (!user) return c.json({ error: "Unauthorized" }, 401)
  const [membership] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.userId, user.id), eq(memberships.orgId, orgId)))
    .limit(1)
  if (!membership) return c.json({ error: "Forbidden" }, 403)
  return null
}

// ── Disputes ────────────────────────────────────────────────────────────────
const createDisputeSchema = z.object({
  orgId: z.uuid(),
  transactionId: z.uuid(),
  reason: z.string().min(1).max(255),
})

export const disputesRoute = new Hono<Ctx>()
  .get("/", zValidator("query", orgQuery), async (c) => {
    const { orgId } = c.req.valid("query")
    const denied = await orgAccessError(c, orgId)
    if (denied) return denied
    const rows = await db
      .select()
      .from(disputes)
      .where(eq(disputes.orgId, orgId))
      .orderBy(desc(disputes.createdAt))
      .limit(100)
    return c.json({ data: rows })
  })
  // PSP dispute callback (or dashboard "simulate dispute"): creates the
  // dispute and fires the charge.dispute.created webhook.
  .post("/", zValidator("json", createDisputeSchema), async (c) => {
    const body = c.req.valid("json")
    const denied = await orgAccessError(c, body.orgId)
    if (denied) return denied
    const [tx] = await db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, body.transactionId), eq(transactions.orgId, body.orgId)))
      .limit(1)
    if (!tx) return c.json({ error: "Transaction not found" }, 404)
    const [d] = await db
      .insert(disputes)
      .values({
        orgId: body.orgId,
        transactionId: tx.id,
        reason: body.reason,
        amount: tx.amount,
        currency: tx.currency,
        providerReference: `dp_${randomBytes(8).toString("hex")}`,
      })
      .returning()
    if (!d) return c.json({ error: "Failed to create dispute" }, 500)
    fireWebhooks(body.orgId, "charge.dispute.created", d)
    await audit(c, "dispute.create", {
      orgId: body.orgId,
      resourceType: "dispute",
      resourceId: d.id,
      metadata: { transactionId: tx.id, reason: body.reason, amount: tx.amount },
    })
    return c.json({ data: d }, 201)
  })
  .patch(
    "/:id",
    zValidator("param", z.object({ id: z.uuid() })),
    zValidator("json", z.object({ status: z.enum(disputeStatusEnum.enumValues) })),
    async (c) => {
      const { id } = c.req.valid("param")
      const { status } = c.req.valid("json")
      const [row] = await db.select().from(disputes).where(eq(disputes.id, id)).limit(1)
      if (!row) return c.json({ error: "Dispute not found" }, 404)
      const denied = await orgAccessError(c, row.orgId)
      if (denied) return denied
      const [updated] = await db
        .update(disputes)
        .set({ status, updatedAt: new Date() })
        .where(eq(disputes.id, id))
        .returning()
      await audit(c, "dispute.update", {
        orgId: row.orgId,
        resourceType: "dispute",
        resourceId: id,
        metadata: { status },
      })
      return c.json({ data: updated })
    },
  )

// ── Saved payment methods ───────────────────────────────────────────────────
export const paymentMethodsRoute = new Hono<Ctx>()
  .get(
    "/",
    zValidator("query", z.object({ orgId: z.uuid(), email: z.string().optional() })),
    async (c) => {
      const { orgId, email } = c.req.valid("query")
      const denied = await orgAccessError(c, orgId)
      if (denied) return denied
      const conditions = [eq(paymentMethods.orgId, orgId)]
      if (email) conditions.push(eq(paymentMethods.customerEmail, email.toLowerCase()))
      const rows = await db
        .select({
          id: paymentMethods.id,
          customerEmail: paymentMethods.customerEmail,
          brand: paymentMethods.brand,
          last4: paymentMethods.last4,
          createdAt: paymentMethods.createdAt,
        })
        .from(paymentMethods)
        .where(and(...conditions))
        .orderBy(desc(paymentMethods.createdAt))
        .limit(100)
      return c.json({ data: rows })
    },
  )
  // Save a method — derived from a paid transaction, or an explicit email
  .post(
    "/",
    zValidator(
      "json",
      z.object({
        orgId: z.uuid(),
        customerEmail: z.email().optional(),
        transactionId: z.uuid().optional(),
      }),
    ),
    async (c) => {
      const body = c.req.valid("json")
      const denied = await orgAccessError(c, body.orgId)
      if (denied) return denied
      let email = body.customerEmail?.toLowerCase()
      let brand: string | null = null
      let last4: string | null = null
      let token = `tok_${randomBytes(12).toString("hex")}`
      if (body.transactionId) {
        const [tx] = await db
          .select()
          .from(transactions)
          .where(
            and(eq(transactions.id, body.transactionId), eq(transactions.orgId, body.orgId)),
          )
          .limit(1)
        if (!tx) return c.json({ error: "Transaction not found" }, 404)
        email = tx.customerEmail
        const card = (tx.metadata as { card?: { brand?: string; last4?: string } } | null)
          ?.card
        brand = card?.brand ?? null
        last4 = card?.last4 ?? null
        token = tx.providerReference ? `tok_${tx.providerReference}` : token
      }
      if (!email) return c.json({ error: "customerEmail or transactionId required" }, 400)
      const [pm] = await db
        .insert(paymentMethods)
        .values({ orgId: body.orgId, customerEmail: email, brand, last4, token })
        .returning({
          id: paymentMethods.id,
          customerEmail: paymentMethods.customerEmail,
          brand: paymentMethods.brand,
          last4: paymentMethods.last4,
          createdAt: paymentMethods.createdAt,
        })
      await audit(c, "payment_method.save", {
        orgId: body.orgId,
        resourceType: "payment_method",
        resourceId: pm!.id,
        metadata: { customerEmail: email, brand, last4 },
      })
      return c.json({ data: pm }, 201)
    },
  )
  .delete("/:id", async (c) => {
    const { id } = c.req.param()
    const [row] = await db
      .select()
      .from(paymentMethods)
      .where(eq(paymentMethods.id, id))
      .limit(1)
    if (!row) return c.json({ error: "Payment method not found" }, 404)
    const denied = await orgAccessError(c, row.orgId)
    if (denied) return denied
    await db.delete(paymentMethods).where(eq(paymentMethods.id, id))
    await audit(c, "payment_method.delete", {
      orgId: row.orgId,
      resourceType: "payment_method",
      resourceId: id,
    })
    return c.json({ data: { ok: true } })
  })

// ── Balance & payouts ───────────────────────────────────────────────────────
export const balanceRoute = new Hono<Ctx>().get(
  "/",
  zValidator("query", orgQuery),
  async (c) => {
    const { orgId } = c.req.valid("query")
    const denied = await orgAccessError(c, orgId)
    if (denied) return denied
    // available = succeeded volume − refunded amounts − paid payouts
    // pending   = pending + requires_capture volume
    const rows = await db
      .select({
        currency: transactions.currency,
        status: transactions.status,
        amount: sql<string>`coalesce(sum(${transactions.amount}), 0)`,
        refunded: sql<string>`coalesce(sum((${transactions.metadata}->>'refundedAmount')::numeric), 0)`,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.orgId, orgId),
          inArray(transactions.status, [
            "succeeded",
            "pending",
            "requires_capture",
            "refunded",
          ]),
        ),
      )
      .groupBy(transactions.currency, transactions.status)
    const paidPayouts = await db
      .select({
        currency: payouts.currency,
        amount: sql<string>`coalesce(sum(${payouts.amount}), 0)`,
      })
      .from(payouts)
      .where(and(eq(payouts.orgId, orgId), eq(payouts.status, "paid")))
      .groupBy(payouts.currency)
    const byCurrency: Record<string, { available: number; pending: number }> = {}
    for (const r of rows) {
      const entry = (byCurrency[r.currency] ??= { available: 0, pending: 0 })
      const amt = Number(r.amount)
      if (r.status === "succeeded") entry.available += amt - Number(r.refunded)
      else if (r.status === "pending" || r.status === "requires_capture") entry.pending += amt
      // "refunded" rows are already netted out of their succeeded original
    }
    for (const p of paidPayouts) {
      const entry = (byCurrency[p.currency] ??= { available: 0, pending: 0 })
      entry.available -= Number(p.amount)
    }
    return c.json({ data: { orgId, currencies: byCurrency } })
  },
)

export const payoutsRoute = new Hono<Ctx>()
  .get("/", zValidator("query", orgQuery), async (c) => {
    const { orgId } = c.req.valid("query")
    const denied = await orgAccessError(c, orgId)
    if (denied) return denied
    const rows = await db
      .select()
      .from(payouts)
      .where(eq(payouts.orgId, orgId))
      .orderBy(desc(payouts.createdAt))
      .limit(100)
    return c.json({ data: rows })
  })
  .post(
    "/",
    zValidator(
      "json",
      z.object({
        orgId: z.uuid(),
        amount: z.number().positive().max(999_999_999.99),
        currency: z
          .string()
          .length(3)
          .transform((value) => value.toUpperCase())
          .default("USD"),
      }),
    ),
    async (c) => {
      const body = c.req.valid("json")
      const denied = await orgAccessError(c, body.orgId)
      if (denied) return denied
      // two-person rule: creating a payout only opens a PENDING payout + approval;
      // an owner/admin settles it via POST /api/approvals/:id/approve
      const available = await availableBalance(body.orgId, body.currency)
      if (body.amount > available + 1e-9) {
        return c.json(
          { error: `Insufficient balance: ${available.toFixed(2)} ${body.currency} available` },
          409,
        )
      }
      const [p] = await db
        .insert(payouts)
        .values({
          orgId: body.orgId,
          amount: body.amount,
          currency: body.currency,
          status: "pending",
        })
        .returning()
      const approval = await createApproval(c, {
        orgId: body.orgId,
        kind: "payout",
        payoutId: p!.id,
        amount: body.amount,
        currency: body.currency,
      })
      await audit(c, "approval.request", {
        orgId: body.orgId,
        resourceType: "approval",
        resourceId: approval.id,
        metadata: { kind: "payout", payoutId: p!.id, amount: body.amount, currency: body.currency },
      })
      return c.json({ data: { payout: p, approval } }, 201)
    },
  )
