import { createHash, randomBytes } from "node:crypto"

import { and, eq, gt } from "drizzle-orm"
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js"

import { sessions, users, type User } from "./schema"

export const SESSION_COOKIE = "session"
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7 // 7 days

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AuthDb = PostgresJsDatabase<any>

export function createSessionToken(): string {
  return randomBytes(32).toString("hex")
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

export async function createSession(
  db: AuthDb,
  userId: string,
): Promise<string> {
  const token = createSessionToken()
  await db.insert(sessions).values({
    userId,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  })
  return token
}

export async function getUserBySessionToken(
  db: AuthDb,
  token: string,
): Promise<User | null> {
  const tokenHash = hashToken(token)
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
    .limit(1)
  return row?.user ?? null
}

export async function deleteSession(db: AuthDb, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)))
}
