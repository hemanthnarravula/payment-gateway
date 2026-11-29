import { zValidator } from "@hono/zod-validator"
import { and, desc, eq } from "drizzle-orm"
import { Hono } from "hono"
import { z } from "zod"

import { memberships, type AuthContext } from "@workspace/auth"

import { db } from "../db"
import { feedback, feedbackCategoryEnum } from "../db/schema"
import { activeOrgFromCookie } from "../lib/org"
import { audit } from "../lib/audit"

type Ctx = { Variables: AuthContext }

const submitSchema = z.object({
  /** Org to file under — defaults to the active-org cookie; must be a membership. */
  orgId: z.uuid().optional(),
  category: z.enum(feedbackCategoryEnum.enumValues).default("other"),
  message: z.string().min(3).max(4000),
})

const listQuery = z.object({ orgId: z.uuid() })

export const feedbackRoute = new Hono<Ctx>()
  // Submit feedback (any signed-in member of the org)
  .post("/", zValidator("json", submitSchema), async (c) => {
    const user = c.get("user")
    if (!user) return c.json({ error: "Unauthorized" }, 401)
    const body = c.req.valid("json")
    const orgId =
      body.orgId ?? (await activeOrgFromCookie(c, user.id)) ?? undefined
    if (!orgId) return c.json({ error: "No active organization — pass orgId" }, 400)
    const [membership] = await db
      .select({ id: memberships.id })
      .from(memberships)
      .where(and(eq(memberships.userId, user.id), eq(memberships.orgId, orgId)))
      .limit(1)
    if (!membership) return c.json({ error: "Forbidden" }, 403)

    const [row] = await db
      .insert(feedback)
      .values({
        orgId,
        userId: user.id,
        email: user.email,
        category: body.category,
        message: body.message,
      })
      .returning()
    await audit(c, "feedback.submit", {
      orgId,
      resourceType: "feedback",
      resourceId: row!.id,
      metadata: { category: body.category },
    })
    return c.json({ data: row }, 201)
  })
  // List an org's feedback — owner/admin only
  .get("/", zValidator("query", listQuery), async (c) => {
    const user = c.get("user")
    if (!user) return c.json({ error: "Unauthorized" }, 401)
    const { orgId } = c.req.valid("query")
    const [membership] = await db
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.userId, user.id), eq(memberships.orgId, orgId)))
      .limit(1)
    if (!membership || (membership.role !== "owner" && membership.role !== "admin")) {
      return c.json({ error: "Forbidden — owner or admin role required" }, 403)
    }
    const rows = await db
      .select()
      .from(feedback)
      .where(eq(feedback.orgId, orgId))
      .orderBy(desc(feedback.createdAt))
      .limit(100)
    return c.json({ data: rows })
  })
