import { and, eq, lt, or } from "drizzle-orm"

import { logAudit, sessions } from "@workspace/auth"

import { db } from "../db"
import { checkoutSessions, idempotencyKeys, transactions } from "../db/schema"
import { fireWebhooks } from "./webhooks"

/**
 * Periodically mark checkout sessions past their expiry as `expired` (and fire
 * `checkout.session.expired`). Lazy expiry also happens on access (GET/pay/flex-context).
 */
export async function sweepExpiredSessions(): Promise<number> {
  const now = new Date()
  const stale = await db
    .select({ session: checkoutSessions, tx: transactions })
    .from(checkoutSessions)
    .innerJoin(transactions, eq(checkoutSessions.transactionId, transactions.id))
    .where(
      and(
        lt(checkoutSessions.expiresAt, now),
        or(eq(transactions.status, "pending"), eq(transactions.status, "processing")),
      ),
    )
    .limit(100)
  for (const row of stale) {
    const [updated] = await db
      .update(transactions)
      .set({ status: "expired", updatedAt: now })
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
  return stale.length
}

/** Delete expired idempotency keys and sessions (housekeeping). */
export async function purgeExpiredRows(): Promise<{ idempotencyKeys: number; sessions: number }> {
  const now = new Date()
  const ik = await db
    .delete(idempotencyKeys)
    .where(lt(idempotencyKeys.expiresAt, now))
    .returning({ id: idempotencyKeys.id })
  const ss = await db
    .delete(sessions)
    .where(lt(sessions.expiresAt, now))
    .returning({ id: sessions.id })
  return { idempotencyKeys: ik?.length ?? 0, sessions: ss?.length ?? 0 }
}

/** Test hook: run one sweep immediately. */
export function startSessionExpirySweeper(intervalMs = 60_000): void {
  const timer = setInterval(() => {
    void sweepExpiredSessions().catch((err) =>
      console.error("[sweeper] expired-session sweep failed:", err),
    )
    void purgeExpiredRows().catch((err) =>
      console.error("[sweeper] purge failed:", err),
    )
  }, intervalMs)
  timer.unref()
  void sweepExpiredSessions().catch(() => {})
  void purgeExpiredRows().catch(() => {})
}

