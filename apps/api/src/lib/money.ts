import { randomBytes } from "node:crypto"

import { and, eq, sql } from "drizzle-orm"

import { db } from "../db"
import { payouts, transactions } from "../db/schema"
import { getPspConnection } from "../psp"
import { refundPayment, type CybersourceCredentials } from "../psp/cybersource"

export type RefundExecution =
  | {
      ok: true
      updated: typeof transactions.$inferSelect
      refundRef: string | null
      refundAmount: number
      totalRefunded: number
      fullyRefunded: boolean
    }
  | { ok: false; status: 409 | 500 | 502; error: string }

/**
 * Execute a refund against a succeeded transaction: PSP refund when the charge
 * has a real PSP reference, local `re_…` reference for test-mode `ch_…` charges.
 * Updates the transaction (status flips to `refunded` only when fully refunded).
 * Webhooks/audit are the caller's job.
 */
export async function executeRefund(
  tx: typeof transactions.$inferSelect,
  requestedAmount?: number,
): Promise<RefundExecution> {
  if (tx.status !== "succeeded") {
    return {
      ok: false,
      status: 409,
      error: `Only succeeded transactions can be refunded (current: ${tx.status})`,
    }
  }
  const priorMeta = (tx.metadata as Record<string, unknown> | null) ?? {}
  const alreadyRefunded = Number(priorMeta.refundedAmount ?? 0)
  const refundable = Number(tx.amount) - alreadyRefunded
  const refundAmount = requestedAmount ?? refundable
  if (refundAmount <= 0 || refundAmount > refundable + 1e-9) {
    return {
      ok: false,
      status: 409,
      error: `Refund amount must be > 0 and ≤ ${refundable.toFixed(2)} ${tx.currency} (already refunded ${alreadyRefunded.toFixed(2)})`,
    }
  }

  let refundRef: string | null = null
  // Test-mode payments carry our own `ch_…` reference, not a PSP id — refund locally.
  const isLocalTestRef = tx.providerReference?.startsWith("ch_") ?? false
  const psp = isLocalTestRef ? null : await getPspConnection(tx.orgId!, "cybersource")
  if (isLocalTestRef) {
    refundRef = `re_${randomBytes(8).toString("hex")}`
  } else if (psp && tx.providerReference) {
    try {
      const r = await refundPayment(
        psp.credentials as unknown as CybersourceCredentials,
        tx.providerReference,
        refundAmount,
        tx.currency || "USD",
        `refund_${tx.id.slice(0, 8)}_${Date.now().toString(36)}`,
      )
      if (!r.ok) {
        return { ok: false, status: 502, error: r.message ?? `PSP refund failed (${r.status})` }
      }
      refundRef = r.id
    } catch (err) {
      const status =
        err instanceof Error && "status" in err ? (err as { status: number }).status : 502
      return {
        ok: false,
        status: status === 500 ? 500 : 502,
        error: err instanceof Error ? err.message : "PSP refund error",
      }
    }
  }

  const totalRefunded = alreadyRefunded + refundAmount
  const fullyRefunded = totalRefunded >= Number(tx.amount) - 1e-9
  const metadata = {
    ...priorMeta,
    refundedAmount: Math.round(totalRefunded * 100) / 100,
    refunds: [
      ...((priorMeta.refunds as unknown[]) ?? []),
      { at: new Date().toISOString(), amount: refundAmount, reference: refundRef },
    ],
  }
  const [updated] = await db
    .update(transactions)
    .set({
      status: fullyRefunded ? "refunded" : "succeeded",
      metadata,
      updatedAt: new Date(),
    })
    .where(eq(transactions.id, tx.id))
    .returning()
  if (!updated) {
    return { ok: false, status: 409, error: "Transaction not found" }
  }
  return { ok: true, updated, refundRef, refundAmount, totalRefunded, fullyRefunded }
}

/**
 * Available balance of an org in one currency:
 * succeeded volume − refunded amounts − already-paid payouts.
 */
export async function availableBalance(orgId: string, currency: string): Promise<number> {
  const [bal] = await db
    .select({
      amount: sql<string>`coalesce(sum(${transactions.amount}), 0) - coalesce(sum((${transactions.metadata}->>'refundedAmount')::numeric), 0)`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.orgId, orgId),
        eq(transactions.status, "succeeded"),
        eq(transactions.currency, currency),
      ),
    )
  const [paidOut] = await db
    .select({ amount: sql<string>`coalesce(sum(${payouts.amount}), 0)` })
    .from(payouts)
    .where(
      and(
        eq(payouts.orgId, orgId),
        eq(payouts.status, "paid"),
        eq(payouts.currency, currency),
      ),
    )
  return Number(bal?.amount ?? 0) - Number(paidOut?.amount ?? 0)
}
