import { zValidator } from "@hono/zod-validator"
import { and, eq } from "drizzle-orm"
import { Hono } from "hono"
import { z } from "zod"

import { logAudit } from "./audit"
import { createApiKey } from "./api-key"
import type { AuthContext } from "./middleware"
import type { AuthDb } from "./session"
import { apiKeys, memberships, type Role } from "./schema"

const ADMIN_ROLES: Role[] = ["owner", "admin"]

const createKeySchema = z.object({
  orgId: z.uuid(),
  name: z.string().min(1).max(255),
  scopes: z.array(z.string()).default(["transactions:read", "transactions:write"]),
  expiresAt: z.coerce.date().optional(),
})

async function requireOrgRole(
  db: AuthDb,
  userId: string,
  orgId: string,
  roles: Role[],
): Promise<boolean> {
  const [row] = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.orgId, orgId)))
    .limit(1)
  return !!row && roles.includes(row.role)
}

export function createApiKeysRouter(db: AuthDb) {
  return new Hono<{ Variables: AuthContext }>()
    // List API keys for an org (any member)
    .get("/", async (c) => {
      const user = c.get("user")
      if (!user) return c.json({ error: "Unauthorized" }, 401)
      const orgId = c.req.query("orgId")
      if (!orgId) return c.json({ error: "orgId query param required" }, 400)
      if (!(await requireOrgRole(db, user.id, orgId, ["owner", "admin", "member"]))) {
        return c.json({ error: "Forbidden" }, 403)
      }
      const rows = await db
        .select({
          id: apiKeys.id,
          orgId: apiKeys.orgId,
          name: apiKeys.name,
          keyPrefix: apiKeys.keyPrefix,
          scopes: apiKeys.scopes,
          lastUsedAt: apiKeys.lastUsedAt,
          expiresAt: apiKeys.expiresAt,
          createdAt: apiKeys.createdAt,
        })
        .from(apiKeys)
        .where(eq(apiKeys.orgId, orgId))
      return c.json({ data: rows })
    })
    // Create a key (owner/admin). The raw key is returned exactly once.
    .post("/", zValidator("json", createKeySchema), async (c) => {
      const user = c.get("user")
      if (!user) return c.json({ error: "Unauthorized" }, 401)
      const body = c.req.valid("json")
      if (!(await requireOrgRole(db, user.id, body.orgId, ADMIN_ROLES))) {
        return c.json({ error: "Forbidden" }, 403)
      }
      const { raw, prefix, record } = await createApiKey(db, {
        orgId: body.orgId,
        createdBy: user.id,
        name: body.name,
        scopes: body.scopes,
        expiresAt: body.expiresAt,
      })
      await logAudit(db, { orgId: body.orgId, actorId: user.id, actorEmail: user.email, action: "api_key.create", resourceType: "api_key", resourceId: record.id, metadata: { name: body.name, scopes: body.scopes } })
      return c.json(
        { data: { ...record, keyPrefix: prefix, rawKey: raw } },
        201,
      )
    })
    // Revoke a key (owner/admin of the same org)
    .delete("/:id", async (c) => {
      const user = c.get("user")
      if (!user) return c.json({ error: "Unauthorized" }, 401)
      const { id } = c.req.param()
      const [key] = await db.select().from(apiKeys).where(eq(apiKeys.id, id)).limit(1)
      if (!key) return c.json({ error: "API key not found" }, 404)
      if (!(await requireOrgRole(db, user.id, key.orgId, ADMIN_ROLES))) {
        return c.json({ error: "Forbidden" }, 403)
      }
      await db.delete(apiKeys).where(eq(apiKeys.id, id))
      await logAudit(db, { orgId: key.orgId, actorId: user.id, actorEmail: user.email, action: "api_key.revoke", resourceType: "api_key", resourceId: id })
      return c.json({ data: { ok: true } })
    })
}
