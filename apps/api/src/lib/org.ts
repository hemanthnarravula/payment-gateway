import { and, eq } from "drizzle-orm"
import type { Context } from "hono"
import { getCookie } from "hono/cookie"

import type { AuthContext } from "@workspace/auth"

import { db } from "../db"
import { memberships } from "../db/schema"

export type OrgCtx = Context<{ Variables: AuthContext }>

/** The org selected in the dashboard sidebar (cookie), if the user is a member of it. */
export async function activeOrgFromCookie(
  c: OrgCtx,
  userId: string,
): Promise<string | null> {
  const active = getCookie(c, "active_org")
  if (!active) return null
  const [row] = await db
    .select({ orgId: memberships.orgId })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.orgId, active)))
    .limit(1)
  return row?.orgId ?? null
}

/**
 * The org a write should land in. API key → its own org (preferred ignored).
 * Session user → `preferred` if it's a membership, else the active-org cookie,
 * else the first membership. Returns { orgId } or { forbidden } when a preferred
 * org isn't a membership.
 */
export async function resolveOrgId(
  c: OrgCtx,
  preferredOrgId?: string,
): Promise<{ orgId: string | null; forbidden?: boolean }> {
  const apiKey = c.get("apiKey")
  if (apiKey) return { orgId: apiKey.orgId }
  const user = c.get("user")
  if (!user) return { orgId: null }
  if (preferredOrgId) {
    const [row] = await db
      .select({ orgId: memberships.orgId })
      .from(memberships)
      .where(and(eq(memberships.userId, user.id), eq(memberships.orgId, preferredOrgId)))
      .limit(1)
    if (!row) return { orgId: null, forbidden: true }
    return { orgId: row.orgId }
  }
  const active = await activeOrgFromCookie(c, user.id)
  if (active) return { orgId: active }
  const [row] = await db
    .select({ orgId: memberships.orgId })
    .from(memberships)
    .where(eq(memberships.userId, user.id))
    .limit(1)
  return { orgId: row?.orgId ?? null }
}

/** Subquery selecting all orgs a session user belongs to (for `inArray` scoping). */
export function userOrgsSubquery(userId: string) {
  return db
    .select({ orgId: memberships.orgId })
    .from(memberships)
    .where(eq(memberships.userId, userId))
}
