import { randomBytes } from "node:crypto"

import { and, eq, gt, isNull, or } from "drizzle-orm"

import { hashToken, type AuthDb } from "./session"
import { apiKeys, type ApiKey } from "./schema"

export const API_KEY_PREFIX = "pg_live_"

export type ApiKeyContext = {
  id: string
  orgId: string
  name: string
  prefix: string
  scopes: string[]
}

export function generateApiKey(): { raw: string; prefix: string; hash: string } {
  const raw = `${API_KEY_PREFIX}${randomBytes(24).toString("base64url")}`
  return { raw, prefix: raw.slice(0, 16), hash: hashToken(raw) }
}

export async function createApiKey(
  db: AuthDb,
  input: {
    orgId: string
    createdBy: string
    name: string
    scopes: string[]
    expiresAt?: Date | null
  },
): Promise<{ raw: string; prefix: string; record: ApiKey }> {
  const { raw, prefix, hash } = generateApiKey()
  const [record] = await db
    .insert(apiKeys)
    .values({
      orgId: input.orgId,
      createdBy: input.createdBy,
      name: input.name,
      keyPrefix: prefix,
      keyHash: hash,
      scopes: input.scopes,
      expiresAt: input.expiresAt ?? null,
    })
    .returning()
  if (!record) throw new Error("Failed to insert api key")
  return { raw, prefix, record }
}

export async function authenticateApiKey(
  db: AuthDb,
  raw: string,
): Promise<ApiKeyContext | null> {
  const keyHash = hashToken(raw)
  const [row] = await db
    .select()
    .from(apiKeys)
    .where(
      and(
        eq(apiKeys.keyHash, keyHash),
        or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, new Date())),
      ),
    )
    .limit(1)
  if (!row) return null
  await db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, row.id))
  return {
    id: row.id,
    orgId: row.orgId,
    name: row.name,
    prefix: row.keyPrefix,
    scopes: row.scopes,
  }
}

export function extractBearer(authHeader: string | undefined): string | null {
  if (!authHeader) return null
  const [scheme, value] = authHeader.split(" ")
  if (scheme?.toLowerCase() !== "bearer" || !value) return null
  return value
}
