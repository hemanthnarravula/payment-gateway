import { and, eq } from "drizzle-orm"
import type { Context } from "hono"

import { memberships, type AuthContext } from "@workspace/auth"

import { db } from "../db"
import { approvals } from "../db/schema"

type Ctx = { Variables: AuthContext }

/**
 * Create a pending approval request (two-person rule for refunds & payouts).
 * Records who asked and how (session user vs API key).
 */
export async function createApproval(
  c: Context<Ctx>,
  input: {
    orgId: string
    kind: "refund" | "payout"
    transactionId?: string
    payoutId?: string
    amount: number
    currency: string
  },
) {
  const user = c.get("user")
  const apiKey = c.get("apiKey")
  const [approval] = await db
    .insert(approvals)
    .values({
      orgId: input.orgId,
      kind: input.kind,
      transactionId: input.transactionId ?? null,
      payoutId: input.payoutId ?? null,
      amount: input.amount,
      currency: input.currency,
      requestedBy: user?.id ?? null,
      requestedVia: user ? "session" : "api_key",
    })
    .returning()
  void apiKey
  return approval!
}

/**
 * Only a session user with owner/admin role in the approval's org may
 * approve/reject (API keys can request but never decide — a human signs off).
 */
export async function canDecideApprovals(
  c: Context<Ctx>,
  orgId: string,
): Promise<{ ok: true; userId: string } | { ok: false; response: Response }> {
  const user = c.get("user")
  if (!user || c.get("apiKey")) {
    return {
      ok: false,
      response: c.json(
        { error: "Approving/rejecting requires a session login with owner or admin role" },
        403,
      ),
    }
  }
  const [membership] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.userId, user.id), eq(memberships.orgId, orgId)))
    .limit(1)
  if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
    return {
      ok: false,
      response: c.json({ error: "Forbidden — owner or admin role required" }, 403),
    }
  }
  return { ok: true, userId: user.id }
}
