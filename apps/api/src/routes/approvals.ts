import { randomBytes } from "node:crypto"

import { zValidator } from "@hono/zod-validator"
import { and, desc, eq } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { Hono } from "hono"
import { z } from "zod"

import { users, type AuthContext } from "@workspace/auth"

import { db } from "../db"
import { approvals, payouts, transactions } from "../db/schema"
import { canDecideApprovals } from "../lib/approvals"
import { audit } from "../lib/audit"
import { availableBalance, executeRefund } from "../lib/money"
import { fireWebhooks } from "../lib/webhooks"
import { orgAccessError } from "./aux"

type Ctx = { Variables: AuthContext }

const requester = alias(users, "requester")
const decider = alias(users, "decider")

const listQuery = z.object({
  orgId: z.uuid(),
  status: z.enum(["pending", "approved", "rejected"]).optional(),
})

export const approvalsRoute = new Hono<Ctx>()
  // List approvals of an org (optionally filtered by status), with actor emails
  .get("/", zValidator("query", listQuery), async (c) => {
    const { orgId, status } = c.req.valid("query")
    const denied = await orgAccessError(c, orgId)
    if (denied) return denied
    const conditions = [eq(approvals.orgId, orgId)]
    if (status) conditions.push(eq(approvals.status, status))
    const rows = await db
      .select({
        id: approvals.id,
        orgId: approvals.orgId,
        kind: approvals.kind,
        transactionId: approvals.transactionId,
        payoutId: approvals.payoutId,
        amount: approvals.amount,
        currency: approvals.currency,
        status: approvals.status,
        requestedVia: approvals.requestedVia,
        requestedByEmail: requester.email,
        decidedByEmail: decider.email,
        decidedAt: approvals.decidedAt,
        createdAt: approvals.createdAt,
        updatedAt: approvals.updatedAt,
      })
      .from(approvals)
      .leftJoin(requester, eq(approvals.requestedBy, requester.id))
      .leftJoin(decider, eq(approvals.decidedBy, decider.id))
      .where(and(...conditions))
      .orderBy(desc(approvals.createdAt))
      .limit(100)
    return c.json({ data: rows })
  })
  // Approve a pending approval → executes the underlying money movement
  .post("/:id/approve", async (c) => {
    const { id } = c.req.param()
    const [approval] = await db
      .select()
      .from(approvals)
      .where(eq(approvals.id, id))
      .limit(1)
    if (!approval) return c.json({ error: "Approval not found" }, 404)
    const denied = await orgAccessError(c, approval.orgId)
    if (denied) return denied
    const decider = await canDecideApprovals(c, approval.orgId)
    if (!decider.ok) return decider.response
    if (approval.status !== "pending") {
      return c.json({ error: `Approval already ${approval.status}` }, 409)
    }

    if (approval.kind === "refund") {
      if (!approval.transactionId) return c.json({ error: "Approval has no transaction" }, 409)
      const [tx] = await db
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.id, approval.transactionId),
            eq(transactions.orgId, approval.orgId),
          ),
        )
        .limit(1)
      if (!tx) return c.json({ error: "Transaction not found" }, 404)
      const result = await executeRefund(tx, approval.amount)
      if (!result.ok) return c.json({ error: result.error }, result.status)
      fireWebhooks(approval.orgId, "payment.refunded", result.updated)
      await audit(c, "transaction.refund", {
        orgId: approval.orgId,
        resourceType: "transaction",
        resourceId: tx.id,
        metadata: {
          amount: result.refundAmount,
          currency: tx.currency,
          refundReference: result.refundRef,
          viaApproval: approval.id,
        },
      })
      const [updated] = await db
        .update(approvals)
        .set({
          status: "approved",
          decidedBy: decider.userId,
          decidedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(approvals.id, id))
        .returning()
      await audit(c, "approval.approve", {
        orgId: approval.orgId,
        resourceType: "approval",
        resourceId: id,
        metadata: { kind: "refund", amount: approval.amount, currency: approval.currency },
      })
      return c.json({ data: { approval: updated, transaction: result.updated } })
    }

    // kind === "payout": re-check balance at decision time, then settle
    if (!approval.payoutId) return c.json({ error: "Approval has no payout" }, 409)
    const [payout] = await db
      .select()
      .from(payouts)
      .where(and(eq(payouts.id, approval.payoutId), eq(payouts.orgId, approval.orgId)))
      .limit(1)
    if (!payout) return c.json({ error: "Payout not found" }, 404)
    if (payout.status !== "pending") {
      return c.json({ error: `Payout is already ${payout.status}` }, 409)
    }
    const available = await availableBalance(approval.orgId, approval.currency)
    if (approval.amount > available + 1e-9) {
      return c.json(
        {
          error: `Insufficient balance at approval time: ${available.toFixed(2)} ${approval.currency} available`,
        },
        409,
      )
    }
    const [paid] = await db
      .update(payouts)
      .set({
        status: "paid",
        providerReference: `po_${randomBytes(8).toString("hex")}`,
        paidAt: new Date(),
      })
      .where(eq(payouts.id, payout.id))
      .returning()
    fireWebhooks(approval.orgId, "payout.paid", paid)
    await audit(c, "payout.create", {
      orgId: approval.orgId,
      resourceType: "payout",
      resourceId: payout.id,
      metadata: { amount: approval.amount, currency: approval.currency, viaApproval: id },
    })
    const [updated] = await db
      .update(approvals)
      .set({
        status: "approved",
        decidedBy: decider.userId,
        decidedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(approvals.id, id))
      .returning()
    await audit(c, "approval.approve", {
      orgId: approval.orgId,
      resourceType: "approval",
      resourceId: id,
      metadata: { kind: "payout", amount: approval.amount, currency: approval.currency },
    })
    return c.json({ data: { approval: updated, payout: paid } })
  })
  // Reject a pending approval → nothing moves; a pending payout is canceled
  .post("/:id/reject", async (c) => {
    const { id } = c.req.param()
    const [approval] = await db
      .select()
      .from(approvals)
      .where(eq(approvals.id, id))
      .limit(1)
    if (!approval) return c.json({ error: "Approval not found" }, 404)
    const denied = await orgAccessError(c, approval.orgId)
    if (denied) return denied
    const decider = await canDecideApprovals(c, approval.orgId)
    if (!decider.ok) return decider.response
    if (approval.status !== "pending") {
      return c.json({ error: `Approval already ${approval.status}` }, 409)
    }
    if (approval.kind === "payout" && approval.payoutId) {
      await db
        .update(payouts)
        .set({ status: "canceled" })
        .where(eq(payouts.id, approval.payoutId))
    }
    const [updated] = await db
      .update(approvals)
      .set({
        status: "rejected",
        decidedBy: decider.userId,
        decidedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(approvals.id, id))
      .returning()
    await audit(c, "approval.reject", {
      orgId: approval.orgId,
      resourceType: "approval",
      resourceId: id,
      metadata: { kind: approval.kind, amount: approval.amount, currency: approval.currency },
    })
    return c.json({ data: updated })
  })
