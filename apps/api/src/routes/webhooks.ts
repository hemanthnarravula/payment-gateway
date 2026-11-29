import { zValidator } from "@hono/zod-validator"
import { and, eq } from "drizzle-orm"
import { Hono, type Context } from "hono"
import { randomBytes } from "node:crypto"
import { z } from "zod"

import type { AuthContext } from "@workspace/auth"

import { db } from "../db"
import { memberships, webhookDeliveries, webhookEndpoints } from "../db/schema"
import { audit } from "../lib/audit"
import { encryptJson } from "../lib/crypto"
import { resolveOrgId } from "../lib/org"
import { fireTestEvent, isSafeWebhookUrl, listDeliveries, redeliver, resolvesToPublicIp } from "../lib/webhooks"

// ── Webhook endpoints (per org). Session-only; writes owner/admin. ──

const ADMIN_ROLES = ["owner", "admin"] as const

async function roleOf(userId: string, orgId: string): Promise<string | null> {
  const [row] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.orgId, orgId)))
    .limit(1)
  return row?.role ?? null
}

const deliveriesQuerySchema = z.object({
  orgId: z.uuid(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
})

const EVENT_TYPES = [
  "payment.succeeded",
  "payment.failed",
  "payment.refunded",
  "checkout.session.expired",
  "payment.authorized",
  "charge.dispute.created",
    "payout.paid",
  "webhook.test",
  "*",
] as const

const createSchema = z.object({
  /** Optional — defaults to the API key's org or the active-org cookie. */
  orgId: z.uuid().optional(),
  url: z
    .url()
    .max(2048)
    .refine(isSafeWebhookUrl, "URL must be http(s) and must not target internal/private hosts"),
  events: z.array(z.enum(EVENT_TYPES)).min(1),
  active: z.boolean().default(true),
})

function publicEndpoint(row: typeof webhookEndpoints.$inferSelect) {
  return {
    id: row.id,
    orgId: row.orgId,
    url: row.url,
    events: row.events,
    active: row.active,
    consecutiveFailures: row.consecutiveFailures,
    lastDeliveryAt: row.lastDeliveryAt,
    lastDeliveryStatus: row.lastDeliveryStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

type Ctx = { Variables: AuthContext }

/** owner/admin membership for session users; API keys may manage their own org. */
async function canManage(c: Context<Ctx>, orgId: string): Promise<boolean> {
  const apiKey = c.get("apiKey")
  if (apiKey) return apiKey.orgId === orgId
  const user = c.get("user")
  if (!user) return false
  const role = await roleOf(user.id, orgId)
  return !!role && ADMIN_ROLES.includes(role as (typeof ADMIN_ROLES)[number])
}

async function canRead(c: Context<Ctx>, orgId: string): Promise<boolean> {
  const apiKey = c.get("apiKey")
  if (apiKey) return apiKey.orgId === orgId
  const user = c.get("user")
  if (!user) return false
  return !!(await roleOf(user.id, orgId))
}

export const webhooksRoute = new Hono<Ctx>()
  // List endpoints of an org (any member); secret never returned
  .get("/", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json({ error: "orgId query param required" }, 400)
    if (!(await canRead(c, orgId))) return c.json({ error: "Forbidden" }, 403)
    const rows = await db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.orgId, orgId))
      .orderBy(webhookEndpoints.createdAt)
    return c.json({ data: rows.map(publicEndpoint) })
  })
  // Create an endpoint (owner/admin). The signing secret is returned exactly once.
  .post("/", zValidator("json", createSchema), async (c) => {
    const body = c.req.valid("json")
    const { orgId, forbidden } = await resolveOrgId(c, body.orgId)
    // An explicit orgId that resolves elsewhere (e.g. another org's API key) is forbidden.
    const mismatch = body.orgId !== undefined && orgId !== null && body.orgId !== orgId
    if (!orgId || forbidden || mismatch || !(await canManage(c, orgId))) {
      return c.json({ error: "Forbidden" }, 403)
    }
    if (!isSafeWebhookUrl(body.url) || !(await resolvesToPublicIp(body.url))) {
      return c.json({ error: "URL must be a public http(s) address" }, 400)
    }
    const secret = `whsec_${randomBytes(24).toString("base64url")}`
    const [created] = await db
      .insert(webhookEndpoints)
      .values({
        orgId,
        url: body.url,
        secret: encryptJson({ secret }),
        events: body.events,
        active: body.active,
        createdBy: c.get("user")?.id ?? null,
      })
      .returning()
    if (!created) return c.json({ error: "Failed to create endpoint" }, 500)
    await audit(c, "webhook.create", { orgId, resourceType: "webhook_endpoint", resourceId: created.id })
    return c.json({ data: { ...publicEndpoint(created), secret } }, 201)
  })
  // Recent deliveries (any member)
  .get("/deliveries", zValidator("query", deliveriesQuerySchema), async (c) => {
    const { orgId, limit, offset } = c.req.valid("query")
    if (!(await canRead(c, orgId))) return c.json({ error: "Forbidden" }, 403)
    const { rows, total } = await listDeliveries(orgId, limit, offset)
    return c.json({
      data: rows.map((r) => ({
        id: r.webhook_deliveries.id,
        endpointId: r.webhook_deliveries.endpointId,
        eventId: r.webhook_deliveries.eventId,
        eventType: r.webhook_deliveries.eventType,
        payload: r.webhook_deliveries.payload,
        status: r.webhook_deliveries.status,
        attempts: r.webhook_deliveries.attempts,
        responseStatus: r.webhook_deliveries.responseStatus,
        lastError: r.webhook_deliveries.lastError,
        createdAt: r.webhook_deliveries.createdAt,
      })),
      count: total,
      limit,
      offset,
    })
  })
  // Send a test event to one endpoint (owner/admin of its org)
  .post("/:id/test", async (c) => {
    const { id } = c.req.param()
    const [row] = await db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, id))
      .limit(1)
    if (!row) return c.json({ error: "Webhook endpoint not found" }, 404)
    if (!(await canManage(c, row.orgId))) {
      return c.json({ error: "Forbidden" }, 403)
    }
    fireTestEvent(row.id)
    await audit(c, "webhook.test", { orgId: row.orgId, resourceType: "webhook_endpoint", resourceId: row.id })
    return c.json({ data: { ok: true } })
  })
  // Redeliver a failed delivery (owner/admin of the endpoint's org)
  .post("/deliveries/:id/redeliver", async (c) => {
    const { id } = c.req.param()
    const [row] = await db
      .select({
        delivery: webhookDeliveries,
        endpoint: webhookEndpoints,
      })
      .from(webhookDeliveries)
      .innerJoin(webhookEndpoints, eq(webhookDeliveries.endpointId, webhookEndpoints.id))
      .where(eq(webhookDeliveries.id, id))
      .limit(1)
    if (!row) return c.json({ error: "Delivery not found" }, 404)
    if (!(await canManage(c, row.endpoint.orgId))) {
      return c.json({ error: "Forbidden" }, 403)
    }
    redeliver(row.delivery.id)
    await audit(c, "webhook.redeliver", {
      orgId: row.endpoint.orgId,
      resourceType: "webhook_delivery",
      resourceId: row.delivery.id,
    })
    return c.json({ data: { ok: true } })
  })
  // Delete an endpoint (owner/admin of its org)
  .delete("/:id", async (c) => {
    const { id } = c.req.param()
    const [row] = await db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, id))
      .limit(1)
    if (!row) return c.json({ error: "Webhook endpoint not found" }, 404)
    if (!(await canManage(c, row.orgId))) {
      return c.json({ error: "Forbidden" }, 403)
    }
    await db.delete(webhookEndpoints).where(eq(webhookEndpoints.id, id))
    await audit(c, "webhook.delete", { orgId: row.orgId, resourceType: "webhook_endpoint", resourceId: id })
    return c.json({ data: { ok: true } })
  })
