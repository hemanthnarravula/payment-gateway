import { and, desc, eq } from "drizzle-orm"
import { Hono } from "hono"
import { z } from "zod"
import { zValidator } from "@hono/zod-validator"

import { auditLogs, memberships, type AuthContext } from "@workspace/auth"

import { db } from "../db"

type Ctx = { Variables: AuthContext }

const querySchema = z.object({
  orgId: z.uuid(),
  action: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})

export const auditRoute = new Hono<Ctx>()
  // Audit log of an org — any member can read, API key only its own org
  .get("/", zValidator("query", querySchema), async (c) => {
    const { orgId, action, limit } = c.req.valid("query")
    const apiKey = c.get("apiKey")
    if (apiKey && apiKey.orgId !== orgId) {
      return c.json({ error: "Forbidden" }, 403)
    }
    const user = c.get("user")
    if (!apiKey && user) {
      const [membership] = await db
        .select({ id: memberships.id })
        .from(memberships)
        .where(and(eq(memberships.userId, user.id), eq(memberships.orgId, orgId)))
        .limit(1)
      if (!membership) return c.json({ error: "Forbidden" }, 403)
    }
    if (!apiKey && !user) return c.json({ error: "Unauthorized" }, 401)

    const conditions = [eq(auditLogs.orgId, orgId)]
    if (action) conditions.push(eq(auditLogs.action, action))
    const rows = await db
      .select()
      .from(auditLogs)
      .where(and(...conditions))
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit)
    return c.json({
      data: rows.map((r) => ({
        id: r.id,
        action: r.action,
        actorEmail: r.actorEmail,
        actorId: r.actorId,
        resourceType: r.resourceType,
        resourceId: r.resourceId,
        metadata: r.metadata,
        ip: r.ip,
        createdAt: r.createdAt,
      })),
    })
  })
