import { zValidator } from "@hono/zod-validator"
import { and, eq } from "drizzle-orm"
import { Hono } from "hono"
import { z } from "zod"

import type { AuthContext } from "@workspace/auth"

import { db } from "../db"
import { memberships, pspConnections, pspModeEnum, pspProviderEnum } from "../db/schema"
import { decryptCredentials, encryptJson } from "../lib/crypto"

// ── PSP connections (per-org Cybersource / Adyen credentials) ──
// Session-only. Reads: any member of the org. Writes: owner/admin.
// Credentials are secret: responses never include them, only their field names.

const ADMIN_ROLES = ["owner", "admin"] as const

async function roleOf(userId: string, orgId: string): Promise<string | null> {
  const [row] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.orgId, orgId)))
    .limit(1)
  return row?.role ?? null
}

const cybersourceCredentials = z.object({
  merchantId: z.string().min(1).max(255),
  keyId: z.string().min(1).max(255),
  secretKey: z.string().min(1).max(512),
})

const adyenCredentials = z.object({
  apiKey: z.string().min(1).max(512),
  merchantAccount: z.string().min(1).max(255),
  clientKey: z.string().min(1).max(255).optional(),
})

const credentialsSchema = z.union([cybersourceCredentials, adyenCredentials])

const createSchema = z.object({
  orgId: z.uuid(),
  provider: z.enum(pspProviderEnum.enumValues),
  name: z.string().min(1).max(255),
  mode: z.enum(pspModeEnum.enumValues).default("test"),
  credentials: credentialsSchema,
  isDefault: z.boolean().default(false),
})

const updateSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  mode: z.enum(pspModeEnum.enumValues).optional(),
  credentials: z
    .union([cybersourceCredentials.partial(), adyenCredentials.partial()])
    .optional(),
  isDefault: z.boolean().optional(),
})

/** Strip secrets; expose only which credential fields are set. */
function publicConnection(row: typeof pspConnections.$inferSelect) {
  const creds = decryptCredentials(row.credentials)
  return {
    id: row.id,
    orgId: row.orgId,
    provider: row.provider,
    name: row.name,
    mode: row.mode,
    isDefault: row.isDefault,
    credentialFields: Object.keys(creds),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

type Ctx = { Variables: AuthContext }

export const pspRoute = new Hono<Ctx>()
  // List connections of an org (any member); secrets masked
  .get("/", async (c) => {
    const user = c.get("user")
    if (!user) return c.json({ error: "Unauthorized" }, 401)
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json({ error: "orgId query param required" }, 400)
    if (!(await roleOf(user.id, orgId))) {
      return c.json({ error: "Forbidden" }, 403)
    }
    const rows = await db
      .select()
      .from(pspConnections)
      .where(eq(pspConnections.orgId, orgId))
      .orderBy(pspConnections.createdAt)
    return c.json({ data: rows.map(publicConnection) })
  })
  // Create a connection (owner/admin)
  .post("/", zValidator("json", createSchema), async (c) => {
    const user = c.get("user")
    if (!user) return c.json({ error: "Unauthorized" }, 401)
    const body = c.req.valid("json")
    const role = await roleOf(user.id, body.orgId)
    if (!role || !ADMIN_ROLES.includes(role as (typeof ADMIN_ROLES)[number])) {
      return c.json({ error: "Forbidden" }, 403)
    }
    if (body.isDefault) {
      await db
        .update(pspConnections)
        .set({ isDefault: false })
        .where(eq(pspConnections.orgId, body.orgId))
    }
    const [created] = await db
      .insert(pspConnections)
      .values({
        orgId: body.orgId,
        provider: body.provider,
        name: body.name,
        mode: body.mode,
        credentials: encryptJson(body.credentials),
        isDefault: body.isDefault,
        createdBy: user.id,
      })
      .returning()
    if (!created) return c.json({ error: "Failed to create connection" }, 500)
    return c.json({ data: publicConnection(created) }, 201)
  })
  // Update a connection (owner/admin of its org); credentials are merged, never echoed
  .patch("/:id", zValidator("json", updateSchema), async (c) => {
    const user = c.get("user")
    if (!user) return c.json({ error: "Unauthorized" }, 401)
    const { id } = c.req.param()
    const body = c.req.valid("json")
    const [row] = await db
      .select()
      .from(pspConnections)
      .where(eq(pspConnections.id, id))
      .limit(1)
    if (!row) return c.json({ error: "PSP connection not found" }, 404)
    const role = await roleOf(user.id, row.orgId)
    if (!role || !ADMIN_ROLES.includes(role as (typeof ADMIN_ROLES)[number])) {
      return c.json({ error: "Forbidden" }, 403)
    }
    if (body.isDefault) {
      await db
        .update(pspConnections)
        .set({ isDefault: false })
        .where(eq(pspConnections.orgId, row.orgId))
    }
    const mergedCredentials = body.credentials
      ? { ...decryptCredentials(row.credentials), ...body.credentials }
      : decryptCredentials(row.credentials)
    const [updated] = await db
      .update(pspConnections)
      .set({
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.mode !== undefined ? { mode: body.mode } : {}),
        credentials: encryptJson(mergedCredentials),
        ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {}),
        updatedAt: new Date(),
      })
      .where(eq(pspConnections.id, id))
      .returning()
    if (!updated) return c.json({ error: "PSP connection not found" }, 404)
    return c.json({ data: publicConnection(updated) })
  })
  // Delete a connection (owner/admin of its org)
  .delete("/:id", async (c) => {
    const user = c.get("user")
    if (!user) return c.json({ error: "Unauthorized" }, 401)
    const { id } = c.req.param()
    const [row] = await db
      .select()
      .from(pspConnections)
      .where(eq(pspConnections.id, id))
      .limit(1)
    if (!row) return c.json({ error: "PSP connection not found" }, 404)
    const role = await roleOf(user.id, row.orgId)
    if (!role || !ADMIN_ROLES.includes(role as (typeof ADMIN_ROLES)[number])) {
      return c.json({ error: "Forbidden" }, 403)
    }
    await db.delete(pspConnections).where(eq(pspConnections.id, id))
    return c.json({ data: { ok: true } })
  })
