import { randomBytes } from "node:crypto"
import { eq } from "drizzle-orm"

import { createApiKey, hashPassword } from "@workspace/auth"

import { db } from "../../db"
import {
  apiKeys,
  memberships,
  organizations,
  transactions,
  users,
} from "../../db/schema"

export async function makeOrgWithKey() {
  const suffix = randomBytes(4).toString("hex")
  const [org] = await db
    .insert(organizations)
    .values({ name: `Test Org ${suffix}`, slug: `test-${suffix}` })
    .returning()
  if (!org) throw new Error("failed to insert org")
  const [user] = await db
    .insert(users)
    .values({
      email: `t-${suffix}@test.dev`,
      name: "Test User",
      passwordHash: hashPassword("pw"),
    })
    .returning()
  if (!user) throw new Error("failed to insert user")
  await db.insert(memberships).values({ orgId: org.id, userId: user.id, role: "owner" })
  const key = await createApiKey(db, {
    orgId: org.id,
    createdBy: user.id,
    name: "test key",
    scopes: ["transactions:read", "transactions:write", "webhooks:read", "webhooks:write", "audit:read"],
  })
  return {
    org,
    user,
    rawKey: key.raw,
    auth: { authorization: `Bearer ${key.raw}` } as Record<string, string>,
  }
}

export async function cleanupOrg(orgId: string, userId: string) {
  await db.delete(transactions).where(eq(transactions.orgId, orgId))
  await db.delete(apiKeys).where(eq(apiKeys.orgId, orgId))
  await db.delete(memberships).where(eq(memberships.orgId, orgId))
  await db.delete(organizations).where(eq(organizations.id, orgId))
  await db.delete(users).where(eq(users.id, userId))
}
