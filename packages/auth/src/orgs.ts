import { logAudit } from "./audit"
import { zValidator } from "@hono/zod-validator"
import { and, eq } from "drizzle-orm"
import { Hono } from "hono"
import { z } from "zod"

import type { AuthContext } from "./middleware"
import type { AuthDb } from "./session"
import {
  memberships,
  organizations,
  rolesEnum,
  users,
  type Membership,
  type Role,
} from "./schema"

const ADMIN_ROLES: Role[] = ["owner", "admin"]

const createOrgSchema = z.object({
  name: z.string().min(1).max(255),
  slug: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[a-z0-9-]+$/, "lowercase letters, numbers and dashes")
    .optional(),
})

const addMemberSchema = z.object({
  email: z.email(),
  role: z.enum(rolesEnum.enumValues).default("member"),
})

const updateMemberSchema = z.object({
  role: z.enum(rolesEnum.enumValues),
})

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "org"
  )
}

async function getMembership(
  db: AuthDb,
  userId: string,
  orgId: string,
): Promise<Membership | null> {
  const [row] = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.orgId, orgId)))
    .limit(1)
  return row ?? null
}

function forbidUnless(c: { json: Function }, cond: boolean, message = "Forbidden") {
  if (!cond) return c.json({ error: message }, 403 as const)
  return null
}

export function createOrgsRouter(db: AuthDb) {
  return new Hono<{ Variables: AuthContext }>()
    // List orgs the current user belongs to
    .get("/", async (c) => {
      const user = c.get("user")
      if (!user) return c.json({ error: "Unauthorized" }, 401)
      const rows = await db
        .select({
          org: organizations,
          role: memberships.role,
        })
        .from(memberships)
        .innerJoin(organizations, eq(memberships.orgId, organizations.id))
        .where(eq(memberships.userId, user.id))
      return c.json({ data: rows })
    })
    // Create an org (creator becomes owner)
    .post("/", zValidator("json", createOrgSchema), async (c) => {
      const user = c.get("user")
      if (!user) return c.json({ error: "Unauthorized" }, 401)
      const { name } = c.req.valid("json")
      const slugBase = c.req.valid("json").slug ?? slugify(name)
      const [org] = await db
        .insert(organizations)
        .values({ name, slug: `${slugBase}-${user.id.slice(0, 8)}` })
        .returning()
      if (!org) return c.json({ error: "Failed to create org" }, 500)
      await db.insert(memberships).values({ orgId: org.id, userId: user.id, role: "owner" })
      await logAudit(db, { orgId: org.id, actorId: user.id, actorEmail: user.email, action: "org.create", resourceType: "organization", resourceId: org.id })
      return c.json({ data: org }, 201)
    })
    // Get an org with its members
    .get("/:orgId", async (c) => {
      const user = c.get("user")
      if (!user) return c.json({ error: "Unauthorized" }, 401)
      const { orgId } = c.req.param()
      const membership = await getMembership(db, user.id, orgId)
      if (!membership) return c.json({ error: "Forbidden" }, 403)
      const [org] = await db
        .select()
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1)
      if (!org) return c.json({ error: "Organization not found" }, 404)
      const members = await db
        .select({
          membership: memberships,
          user: { id: users.id, email: users.email, name: users.name },
        })
        .from(memberships)
        .innerJoin(users, eq(memberships.userId, users.id))
        .where(eq(memberships.orgId, orgId))
      return c.json({ data: { ...org, role: membership.role, members } })
    })
    // Update org name + hosted-checkout branding (owner/admin)
    .patch(
      "/:orgId",
      zValidator(
        "json",
        z.object({
          name: z.string().min(1).max(255).optional(),
          logoUrl: z.url().max(2048).nullish(),
          accentColor: z
            .string()
            .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, "Invalid hex color, e.g. #2563eb")
            .nullish(),
        }),
      ),
      async (c) => {
      const user = c.get("user")
      if (!user) return c.json({ error: "Unauthorized" }, 401)
      const { orgId } = c.req.param()
      const membership = await getMembership(db, user.id, orgId)
      const denied = forbidUnless(c, !!membership && ADMIN_ROLES.includes(membership.role))
      if (denied) return denied
      const body = c.req.valid("json")
      const patch: { name?: string; logoUrl?: string | null; accentColor?: string | null; updatedAt: Date } = { updatedAt: new Date() }
      if (body.name !== undefined) patch.name = body.name
      if (body.logoUrl !== undefined) patch.logoUrl = body.logoUrl
      if (body.accentColor !== undefined) patch.accentColor = body.accentColor
      const [org] = await db
        .update(organizations)
        .set(patch)
        .where(eq(organizations.id, orgId))
        .returning()
      if (!org) return c.json({ error: "Organization not found" }, 404)
      return c.json({ data: org })
    })
    // Delete org (owner only)
    .delete("/:orgId", async (c) => {
      const user = c.get("user")
      if (!user) return c.json({ error: "Unauthorized" }, 401)
      const { orgId } = c.req.param()
      const membership = await getMembership(db, user.id, orgId)
      const denied = forbidUnless(c, membership?.role === "owner")
      if (denied) return denied
      await db.delete(organizations).where(eq(organizations.id, orgId))
      return c.json({ data: { ok: true } })
    })
    // Add a member by email (owner/admin)
    .post("/:orgId/members", zValidator("json", addMemberSchema), async (c) => {
      const user = c.get("user")
      if (!user) return c.json({ error: "Unauthorized" }, 401)
      const { orgId } = c.req.param()
      const membership = await getMembership(db, user.id, orgId)
      const denied = forbidUnless(c, !!membership && ADMIN_ROLES.includes(membership.role))
      if (denied) return denied
      const { email, role } = c.req.valid("json")
      const [target] = await db
        .select()
        .from(users)
        .where(eq(users.email, email.toLowerCase()))
        .limit(1)
      if (!target) return c.json({ error: "User not found — they must sign up first" }, 404)
      const [row] = await db
        .insert(memberships)
        .values({ orgId, userId: target.id, role })
        .onConflictDoUpdate({
          target: [memberships.orgId, memberships.userId],
          set: { role },
        })
        .returning()
      await logAudit(db, { orgId, actorId: user.id, actorEmail: user.email, action: "org.member.add", resourceType: "membership", resourceId: row?.id, metadata: { email, role } })
      return c.json({ data: row }, 201)
    })
    // Change a member's role (owner/admin; only owner can grant owner)
    .patch(
      "/:orgId/members/:userId",
      zValidator("json", updateMemberSchema),
      async (c) => {
        const user = c.get("user")
        if (!user) return c.json({ error: "Unauthorized" }, 401)
        const { orgId, userId } = c.req.param()
        const membership = await getMembership(db, user.id, orgId)
        const { role } = c.req.valid("json")
        const denied = forbidUnless(
          c,
          !!membership &&
            ADMIN_ROLES.includes(membership.role) &&
            (role !== "owner" || membership.role === "owner"),
        )
        if (denied) return denied
        const [row] = await db
          .update(memberships)
          .set({ role })
          .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)))
          .returning()
        if (!row) return c.json({ error: "Membership not found" }, 404)
        await logAudit(db, { orgId, actorId: user.id, actorEmail: user.email, action: "org.member.role", resourceType: "membership", resourceId: row.id, metadata: { userId, role } })
        return c.json({ data: row })
      },
    )
    // Remove a member (owner/admin; cannot remove the last owner)
    .delete("/:orgId/members/:userId", async (c) => {
      const user = c.get("user")
      if (!user) return c.json({ error: "Unauthorized" }, 401)
      const { orgId, userId } = c.req.param()
      const membership = await getMembership(db, user.id, orgId)
      const denied = forbidUnless(c, !!membership && ADMIN_ROLES.includes(membership.role))
      if (denied) return denied
      const owners = await db
        .select()
        .from(memberships)
        .where(and(eq(memberships.orgId, orgId), eq(memberships.role, "owner")))
      if (owners.length <= 1 && owners[0]?.userId === userId) {
        return c.json({ error: "Cannot remove the last owner" }, 400)
      }
      await db
        .delete(memberships)
        .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)))
      await logAudit(db, { orgId, actorId: user.id, actorEmail: user.email, action: "org.member.remove", resourceType: "membership", metadata: { userId } })
      return c.json({ data: { ok: true } })
    })
}
