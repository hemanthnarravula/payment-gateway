import { and, eq, gt } from "drizzle-orm"
import type { Context } from "hono"
import type { ContentfulStatusCode } from "hono/utils/http-status"

import { db } from "../db"
import { idempotencyKeys } from "../db/schema"
import { resolveOrgId } from "./org"

/**
 * Stripe-style idempotency: callers pass an `Idempotency-Key` header on
 * mutating requests. The first response for (org, key) is stored (24 h) and
 * replayed with `Idempotent-Replayed: true` on duplicates.
 */

type Ctx = { Variables: { user?: { id: string }; apiKey?: { orgId: string } } }

export async function lookupIdempotent(
  c: Context<any>,
  key: string,
): Promise<{ statusCode: number; response: unknown } | null> {
  const { orgId } = await resolveOrgId(c as never)
  if (!orgId) return null
  const [row] = await db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.orgId, orgId),
        eq(idempotencyKeys.key, key),
        gt(idempotencyKeys.expiresAt, new Date()),
      ),
    )
    .limit(1)
  return row ? { statusCode: row.statusCode, response: row.response } : null
}

export async function storeIdempotent(
  c: Context<any>,
  key: string,
  statusCode: number,
  response: unknown,
): Promise<void> {
  const { orgId } = await resolveOrgId(c as never)
  if (!orgId) return
  await db
    .insert(idempotencyKeys)
    .values({
      orgId,
      key,
      statusCode,
      response,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })
    .onConflictDoNothing()
}

export function idempotencyKeyOf(c: Context<any>): string | null {
  const key = c.req.header("idempotency-key")
  return key && key.length > 0 && key.length <= 255 ? key : null
}

/**
 * Wrap a mutating handler: with an `Idempotency-Key` header, the first response
 * is stored and replayed (`Idempotent-Replayed: true`) for duplicates within 24 h.
 */
export async function withIdempotency(
  c: Context<any>,
  fn: () => Promise<Response>,
): Promise<Response> {
  const key = idempotencyKeyOf(c)
  if (!key) return fn()
  const hit = await lookupIdempotent(c, key)
  if (hit) {
    return c.json(hit.response, hit.statusCode as ContentfulStatusCode, {
      "Idempotent-Replayed": "true",
    })
  }
  const res = await fn()
  const body = await res.clone().json().catch(() => null)
  await storeIdempotent(c, key, res.status, body)
  return c.json(body, res.status as ContentfulStatusCode, { "Idempotent-Replayed": "false" })
}
