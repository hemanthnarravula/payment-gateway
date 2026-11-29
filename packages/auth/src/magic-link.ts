import { randomBytes } from "node:crypto"

import { and, eq, gt, isNull } from "drizzle-orm"

import { hashPassword } from "./password"
import { createSession, hashToken, type AuthDb } from "./session"
import { magicLinks, users, type User } from "./schema"

export const MAGIC_LINK_TTL_MS = 15 * 60 * 1000 // 15 minutes

const AUTH_APP_URL = process.env.AUTH_APP_URL ?? "http://localhost:3002"

/** Creates a magic link token. In dev the URL is logged (no mail provider wired yet). */
export async function createMagicLink(
  db: AuthDb,
  email: string,
): Promise<{ token: string; url: string }> {
  const token = randomBytes(32).toString("hex")
  await db.insert(magicLinks).values({
    email: email.toLowerCase(),
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS),
  })
  // fragment (#) — never sent to the server, so it can't land in logs or Referer headers
  const url = `${AUTH_APP_URL}/magic-link#token=${token}`
  if (process.env.NODE_ENV !== "production") {
    console.log(`[magic-link] ${email.toLowerCase()} → ${url}`)
  }
  return { token, url }
}

/**
 * Consumes a magic link token: marks it used, finds or auto-provisions the user
 * by email, and creates a session. Returns the user + raw session token.
 */
export async function consumeMagicLink(
  db: AuthDb,
  token: string,
): Promise<{ user: User; sessionToken: string } | null> {
  const tokenHash = hashToken(token)
  const [link] = await db
    .select()
    .from(magicLinks)
    .where(
      and(
        eq(magicLinks.tokenHash, tokenHash),
        gt(magicLinks.expiresAt, new Date()),
        isNull(magicLinks.consumedAt),
      ),
    )
    .limit(1)
  if (!link) return null

  await db
    .update(magicLinks)
    .set({ consumedAt: new Date() })
    .where(eq(magicLinks.id, link.id))

  const email = link.email
  let [user] = await db.select().from(users).where(eq(users.email, email)).limit(1)
  if (!user) {
    ;[user] = await db
      .insert(users)
      .values({
        email,
        name: email.split("@")[0] ?? email,
        passwordHash: hashPassword(randomBytes(32).toString("hex")),
      })
      .returning()
    if (!user) return null
  }

  const sessionToken = await createSession(db, user.id)
  return { user, sessionToken }
}
