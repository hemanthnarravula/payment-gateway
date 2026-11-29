import { auditLogs } from "./schema"
import type { AuthDb } from "./session"

export type AuditInput = {
  orgId?: string | null
  actorId?: string | null
  actorEmail?: string | null
  action: string
  resourceType?: string | null
  resourceId?: string | null
  metadata?: Record<string, unknown> | null
  ip?: string | null
  userAgent?: string | null
}

/** Append-only audit trail. Never throws — auditing must not break the request. */
export async function logAudit(db: AuthDb, input: AuditInput): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      orgId: input.orgId ?? null,
      actorId: input.actorId ?? null,
      actorEmail: input.actorEmail ?? null,
      action: input.action,
      resourceType: input.resourceType ?? null,
      resourceId: input.resourceId ?? null,
      metadata: input.metadata ?? null,
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
    })
  } catch (err) {
    console.error("[audit] failed to write:", err)
  }
}
