import type { Context, Next } from "hono"
import { getCookie } from "hono/cookie"

import { extractBearer, authenticateApiKey, type ApiKeyContext } from "./api-key"
import { getUserBySessionToken, SESSION_COOKIE, type AuthDb } from "./session"
import type { User } from "./schema"

export type AuthContext = {
  user?: User
  apiKey?: ApiKeyContext
}

/** 401 unless a valid session cookie is present; sets `user`. */
export function createRequireAuth(db: AuthDb) {
  return async (c: Context<{ Variables: AuthContext }>, next: Next) => {
    const token = getCookie(c, SESSION_COOKIE)
    const user = token ? await getUserBySessionToken(db, token) : null
    if (!user) return c.json({ error: "Unauthorized" }, 401)
    c.set("user", user)
    await next()
  }
}

/** 401 unless a valid `Authorization: Bearer pg_live_…` key is present; sets `apiKey`. */
export function createApiKeyAuth(db: AuthDb) {
  return async (c: Context<{ Variables: AuthContext }>, next: Next) => {
    const raw = extractBearer(c.req.header("authorization"))
    const apiKey = raw ? await authenticateApiKey(db, raw) : null
    if (!apiKey) return c.json({ error: "Unauthorized" }, 401)
    c.set("apiKey", apiKey)
    await next()
  }
}

/** Session cookie OR API key; sets `user` or `apiKey`. */
export function createRequireAnyAuth(db: AuthDb) {
  return async (c: Context<{ Variables: AuthContext }>, next: Next) => {
    const token = getCookie(c, SESSION_COOKIE)
    const user = token ? await getUserBySessionToken(db, token) : null
    if (user) {
      c.set("user", user)
      return next()
    }
    const raw = extractBearer(c.req.header("authorization"))
    const apiKey = raw ? await authenticateApiKey(db, raw) : null
    if (!apiKey) return c.json({ error: "Unauthorized" }, 401)
    c.set("apiKey", apiKey)
    await next()
  }
}
