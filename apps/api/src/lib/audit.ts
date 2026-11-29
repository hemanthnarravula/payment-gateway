import { logAudit } from "@workspace/auth"
import type { Context } from "hono"

import { db } from "../db"
import { clientIp } from "./rate-limit"

/** Write an audit-log row from a Hono context. Never throws. */
export function audit(
  c: Context<any>,
  action: string,
  opts: {
    orgId?: string | null
    resourceType?: string
    resourceId?: string
    metadata?: Record<string, unknown>
  } = {},
): Promise<void> {
  const user = c.get("user")
  const apiKey = c.get("apiKey")
  return logAudit(db, {
    orgId: opts.orgId ?? apiKey?.orgId ?? null,
    actorId: user?.id ?? null,
    actorEmail: user?.email ?? null,
    action,
    resourceType: opts.resourceType ?? null,
    resourceId: opts.resourceId ?? null,
    metadata: opts.metadata ?? null,
    ip: c.req.header("x-forwarded-for") ? clientIp(c) : null,
    userAgent: c.req.header("user-agent") ?? null,
  })
}
