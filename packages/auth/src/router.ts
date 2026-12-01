import { zValidator } from "@hono/zod-validator"
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server"
import { and, eq, gt, ne } from "drizzle-orm"
import { Hono, type Context } from "hono"
import { deleteCookie, getCookie, setCookie } from "hono/cookie"
import { randomBytes } from "node:crypto"
import { z } from "zod"

import { consumeMagicLink, createMagicLink } from "./magic-link"
import {
  buildAuthorizeUrl,
  exchangeCode,
  fetchUserinfo,
  getDiscovery,
  getOidcProvider,
} from "./oidc"
import { logAudit } from "./audit"
import { checkRateLimit, clientIp, safeEqual } from "./rate-limit"
import { hashPassword, verifyPassword } from "./password"
import {
  createSession,
  deleteSession,
  getUserBySessionToken,
  hashToken,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  type AuthDb,
} from "./session"
import {
  memberships,
  oauthAccounts,
  organizations,
  passkeys,
  sessions,
  ssoClients,
  users,
  type User,
} from "./schema"
import {
  storeChallenge,
  takeChallenge,
  WEBAUTHN_ORIGIN,
  WEBAUTHN_RP_ID,
  WEBAUTHN_RP_NAME,
} from "./webauthn"
import type { AuthContext } from "./middleware"

const APP_URL = process.env.APP_URL ?? "http://localhost:3000"
const AUTH_APP_URL = process.env.AUTH_APP_URL ?? "http://localhost:3002"

export type PublicUser = Omit<User, "passwordHash">
export type { AuthContext }

const signupSchema = z.object({
  name: z.string().min(1).max(255),
  email: z.email(),
  password: z.string().min(8).max(72),
})

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(72),
})

const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1).max(72),
})

const magicLinkSchema = z.object({ email: z.email() })

const ssoAuthorizeQuery = z.object({
  client_id: z.string().min(1),
  redirect_uri: z.string().min(1),
  state: z.string().optional(),
})

function publicUser(user: User): PublicUser {
  const { passwordHash, ...rest } = user
  void passwordHash
  return rest
}

// In production the Next apps live on subdomains of one custom domain
// (web.example.com, auth.example.com, …) — share cookies across them via
// COOKIE_DOMAIN=.example.com. Locally it stays unset (host-only cookie;
// cookies ignore ports, so one login works across :3000/:3002/:3001).
function cookieDomain(): string | undefined {
  return process.env.COOKIE_DOMAIN || undefined
}

function setSessionCookie(c: Context, token: string) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    // secure in production / whenever the request arrived over https
    secure: process.env.NODE_ENV === "production" || c.req.url.startsWith("https://"),
    path: "/",
    domain: cookieDomain(),
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  })
}

async function findClient(db: AuthDb, clientId: string) {
  const [row] = await db
    .select()
    .from(ssoClients)
    .where(eq(ssoClients.clientId, clientId))
    .limit(1)
  return row ?? null
}

/**
 * Strict redirect_uri match: same origin AND the path must equal the registered
 * path or sit under it at a path boundary (defeats `https://app.com.evil.com`
 * and `https://app.com/allowed/../../..` style prefix tricks).
 */
function isRedirectAllowed(client: { redirectUris: string[] }, redirectUri: string) {
  let target: URL
  try {
    target = new URL(redirectUri)
  } catch {
    return false
  }
  if (target.protocol !== "https:" && target.protocol !== "http:") return false
  return client.redirectUris.some((allowed) => {
    let base: URL
    try {
      base = new URL(allowed)
    } catch {
      return false
    }
    if (base.origin !== target.origin) return false
    const basePath = base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`
    return target.pathname === base.pathname || target.pathname.startsWith(basePath)
  })
}

/** Precomputed hash used to equalize login timing for unknown emails. */
const DUMMY_HASH = hashPassword("dummy-password-for-timing-equalization")

function withState(redirectUri: string, state?: string) {
  if (!state) return redirectUri
  const url = new URL(redirectUri)
  url.searchParams.set("state", state)
  return url.toString()
}

/** Creates a personal org + owner membership for a freshly registered user. */
async function createPersonalOrg(db: AuthDb, user: User) {
  const [org] = await db
    .insert(organizations)
    .values({ name: `${user.name}'s workspace`, slug: `ws-${user.id.replace(/-/g, "").slice(0, 20)}` })
    .returning()
  if (org) {
    await db.insert(memberships).values({ orgId: org.id, userId: user.id, role: "owner" })
  }
  return org
}

export function createAuthRouter(db: AuthDb) {
  return (
    new Hono<{ Variables: AuthContext }>()
      // ── Email + password ──────────────────────────────────────────────
      .post("/signup", zValidator("json", signupSchema), async (c) => {
        const ip = clientIp(c)
        const rl = checkRateLimit(`signup:${ip}`, 5, 60 * 60 * 1000)
        if (!rl.allowed) {
          return c.json({ error: "Too many signups — try again later" }, 429, {
            "Retry-After": String(rl.retryAfter),
          })
        }
        const { name, password, email: rawEmail } = c.req.valid("json")
        const email = rawEmail.toLowerCase()
        const [existing] = await db
          .select()
          .from(users)
          .where(eq(users.email, email))
          .limit(1)
        if (existing) return c.json({ error: "Email already registered" }, 409)
        const [user] = await db
          .insert(users)
          .values({ name, email, passwordHash: hashPassword(password) })
          .returning()
        if (!user) return c.json({ error: "Failed to create user" }, 500)
        await createPersonalOrg(db, user)
        const token = await createSession(db, user.id)
        setSessionCookie(c, token)
        await logAudit(db, { actorId: user.id, actorEmail: user.email, action: "auth.signup", ip: c.req.header("x-forwarded-for") ?? null, userAgent: c.req.header("user-agent") ?? null })
        return c.json({ data: publicUser(user) }, 201)
      })
      .post("/login", zValidator("json", loginSchema), async (c) => {
        const ip = clientIp(c)
        const rl = checkRateLimit(`login:${ip}`, 10, 10 * 60 * 1000)
        if (!rl.allowed) {
          await logAudit(db, { actorEmail: c.req.valid("json").email, action: "auth.login.ratelimited", ip })
          return c.json({ error: "Too many login attempts — try again later" }, 429, {
            "Retry-After": String(rl.retryAfter),
          })
        }
        const { password, email: rawEmail } = c.req.valid("json")
        const email = rawEmail.toLowerCase()
        const [user] = await db
          .select()
          .from(users)
          .where(eq(users.email, email))
          .limit(1)
        // always run a scrypt verify (dummy hash when the user doesn't exist) so
        // response timing doesn't reveal whether an email is registered
        if (!user) verifyPassword(password, DUMMY_HASH)
        if (!user || !verifyPassword(password, user.passwordHash)) {
          await logAudit(db, { actorEmail: email, action: "auth.login.failed", ip: c.req.header("x-forwarded-for") ?? null, userAgent: c.req.header("user-agent") ?? null })
          return c.json({ error: "Invalid email or password" }, 401)
        }
        const token = await createSession(db, user.id)
        setSessionCookie(c, token)
        await logAudit(db, { actorId: user.id, actorEmail: user.email, action: "auth.login", ip: c.req.header("x-forwarded-for") ?? null, userAgent: c.req.header("user-agent") ?? null })
        return c.json({ data: publicUser(user) })
      })
      .post("/logout", async (c) => {
        const token = getCookie(c, SESSION_COOKIE)
        if (token) {
          const user = await getUserBySessionToken(db, token)
          await deleteSession(db, token)
          if (user) {
            await logAudit(db, { actorId: user.id, actorEmail: user.email, action: "auth.logout", ip: c.req.header("x-forwarded-for") ?? null, userAgent: c.req.header("user-agent") ?? null })
          }
        }
        deleteCookie(c, SESSION_COOKIE, { path: "/" })
        return c.json({ data: { ok: true } })
      })
      .get("/me", async (c) => {
        const token = getCookie(c, SESSION_COOKIE)
        const user = token ? await getUserBySessionToken(db, token) : null
        if (!user) return c.json({ error: "Unauthorized" }, 401)
        return c.json({ data: publicUser(user) })
      })

      // ── Session management + password (settings page) ───────────────────
      .get("/sessions", async (c) => {
        const token = getCookie(c, SESSION_COOKIE)
        const user = token ? await getUserBySessionToken(db, token) : null
        if (!user) return c.json({ error: "Unauthorized" }, 401)
        const currentHash = hashToken(token ?? "")
        const rows = await db
          .select({
            id: sessions.id,
            tokenHash: sessions.tokenHash,
            createdAt: sessions.createdAt,
            expiresAt: sessions.expiresAt,
          })
          .from(sessions)
          .where(and(eq(sessions.userId, user.id), gt(sessions.expiresAt, new Date())))
        return c.json({
          data: rows.map(({ tokenHash, ...row }) => ({
            ...row,
            current: tokenHash === currentHash,
          })),
        })
      })
      .post("/password/change", zValidator("json", changePasswordSchema), async (c) => {
        const token = getCookie(c, SESSION_COOKIE)
        const user = token ? await getUserBySessionToken(db, token) : null
        if (!user) return c.json({ error: "Unauthorized" }, 401)
        const { currentPassword, newPassword } = c.req.valid("json")
        if (!verifyPassword(currentPassword, user.passwordHash)) {
          return c.json({ error: "Current password is incorrect" }, 401)
        }
        await db
          .update(users)
          .set({ passwordHash: hashPassword(newPassword) })
          .where(eq(users.id, user.id))
        // revoke every other session so a stolen session can't survive a password change
        await db
          .delete(sessions)
          .where(and(eq(sessions.userId, user.id), ne(sessions.tokenHash, hashToken(token!))))
        await logAudit(db, { actorId: user.id, actorEmail: user.email, action: "auth.password.change", ip: c.req.header("x-forwarded-for") ?? null, userAgent: c.req.header("user-agent") ?? null })
        return c.json({ data: { ok: true } })
      })
      .delete("/sessions/:id", async (c) => {
        const token = getCookie(c, SESSION_COOKIE)
        const user = token ? await getUserBySessionToken(db, token) : null
        if (!user) return c.json({ error: "Unauthorized" }, 401)
        const { id } = c.req.param()
        const [row] = await db
          .select({ id: sessions.id, tokenHash: sessions.tokenHash })
          .from(sessions)
          .where(and(eq(sessions.id, id), eq(sessions.userId, user.id)))
          .limit(1)
        if (!row) return c.json({ error: "Session not found" }, 404)
        await db.delete(sessions).where(eq(sessions.id, row.id))
        await logAudit(db, { actorId: user.id, actorEmail: user.email, action: "auth.session.revoke", resourceType: "session", resourceId: row.id })
        if (token && row.tokenHash === hashToken(token)) {
          deleteCookie(c, SESSION_COOKIE, { path: "/" })
        }
        return c.json({ data: { ok: true } })
      })

      // ── Magic link (passwordless email) ───────────────────────────────
      .post("/magic-link", zValidator("json", magicLinkSchema), async (c) => {
        const ip = clientIp(c)
        const magicEmail = c.req.valid("json").email.toLowerCase()
        const rl = checkRateLimit(`magic:${ip}:${magicEmail}`, 5, 10 * 60 * 1000)
        if (!rl.allowed) {
          return c.json({ error: "Too many magic-link requests — try again later" }, 429, {
            "Retry-After": String(rl.retryAfter),
          })
        }
        const { email } = c.req.valid("json")
        await createMagicLink(db, email) // always 200 to avoid account enumeration
        return c.json({ data: { ok: true } })
      })
      .post(
        "/magic-link/consume",
        zValidator("json", z.object({ token: z.string().min(10) })),
        async (c) => {
          const { token } = c.req.valid("json")
          const result = await consumeMagicLink(db, token)
          if (!result) return c.json({ error: "Invalid or expired link" }, 401)
          setSessionCookie(c, result.sessionToken)
          return c.json({ data: publicUser(result.user) })
        },
      )

      // ── SSO: authorize / resolve ──────────────────────────────────────
      // GET /sso/authorize?client_id&redirect_uri&state
      //   valid session → 302 back to the client app (cookie rides along)
      //   no session    → 302 to the auth app's /login with the params kept
      .get("/sso/authorize", zValidator("query", ssoAuthorizeQuery), async (c) => {
        const { client_id, redirect_uri, state } = c.req.valid("query")
        const client = await findClient(db, client_id)
        if (!client || !isRedirectAllowed(client, redirect_uri)) {
          return c.json({ error: "Unknown client or redirect_uri" }, 400)
        }
        // bind the flow: resolve later requires state to match this one-time httpOnly cookie
        setCookie(c, "sso_state", state ?? "none", {
          httpOnly: true,
          sameSite: "Lax",
          path: "/",
          domain: cookieDomain(),
          maxAge: 600,
        })
        const token = getCookie(c, SESSION_COOKIE)
        const user = token ? await getUserBySessionToken(db, token) : null
        if (!user) {
          const login = new URL("/login", AUTH_APP_URL)
          login.searchParams.set("client_id", client_id)
          login.searchParams.set("redirect_uri", redirect_uri)
          if (state) login.searchParams.set("state", state)
          return c.redirect(login.toString(), 302)
        }
        return c.redirect(withState(redirect_uri, state), 302)
      })
      // GET /sso/resolve — for the auth UI after login: returns where to send the user
      .get("/sso/resolve", zValidator("query", ssoAuthorizeQuery), async (c) => {
        const token = getCookie(c, SESSION_COOKIE)
        const user = token ? await getUserBySessionToken(db, token) : null
        if (!user) return c.json({ error: "Unauthorized" }, 401)
        const { client_id, redirect_uri, state } = c.req.valid("query")
        const client = await findClient(db, client_id)
        if (!client || !isRedirectAllowed(client, redirect_uri)) {
          return c.json({ error: "Unknown client or redirect_uri" }, 400)
        }
        const expected = getCookie(c, "sso_state")
        if (!expected || !safeEqual(state ?? "none", expected)) {
          return c.json({ error: "Invalid or expired SSO state" }, 400)
        }
        deleteCookie(c, "sso_state", { path: "/" })
        return c.json({ data: { redirectTo: withState(redirect_uri, state) } })
      })

      // ── Passkeys (WebAuthn) ───────────────────────────────────────────
      .post("/passkey/register/options", async (c) => {
        const token = getCookie(c, SESSION_COOKIE)
        const user = token ? await getUserBySessionToken(db, token) : null
        if (!user) return c.json({ error: "Unauthorized" }, 401)
        const existing = await db
          .select()
          .from(passkeys)
          .where(eq(passkeys.userId, user.id))
        const challengeId = randomBytes(16).toString("hex")
        const options = await generateRegistrationOptions({
          rpName: WEBAUTHN_RP_NAME,
          rpID: WEBAUTHN_RP_ID,
          userName: user.email,
          userID: new TextEncoder().encode(user.id),
          attestationType: "none",
          excludeCredentials: existing.map((p) => ({ id: p.credentialId })),
        })
        storeChallenge(challengeId, options.challenge)
        return c.json({ data: { challengeId, options } })
      })
      .post(
        "/passkey/register/verify",
        zValidator("json", z.object({ challengeId: z.string(), response: z.any() })),
        async (c) => {
          const token = getCookie(c, SESSION_COOKIE)
          const user = token ? await getUserBySessionToken(db, token) : null
          if (!user) return c.json({ error: "Unauthorized" }, 401)
          const { challengeId, response } = c.req.valid("json")
          const challenge = takeChallenge(challengeId)
          if (!challenge) return c.json({ error: "Challenge expired" }, 400)
          try {
            const verification = await verifyRegistrationResponse({
              response: response as RegistrationResponseJSON,
              expectedChallenge: challenge,
              expectedOrigin: WEBAUTHN_ORIGIN,
              expectedRPID: WEBAUTHN_RP_ID,
              requireUserVerification: false,
            })
            const credential = verification.registrationInfo?.credential
            if (!verification.verified || !credential) {
              return c.json({ error: "Verification failed" }, 400)
            }
            await db.insert(passkeys).values({
              userId: user.id,
              credentialId: credential.id,
              publicKey: Buffer.from(credential.publicKey).toString("base64url"),
              counter: credential.counter,
              transports: (credential.transports ?? []) as string[],
            })
            return c.json({ data: { ok: true } })
          } catch {
            return c.json({ error: "Verification failed" }, 400)
          }
        },
      )
      .post(
        "/passkey/login/options",
        zValidator("json", z.object({}).passthrough().optional()),
        async (c) => {
          const challengeId = randomBytes(16).toString("hex")
          const options = await generateAuthenticationOptions({
            rpID: WEBAUTHN_RP_ID,
            userVerification: "preferred",
          })
          storeChallenge(challengeId, options.challenge)
          return c.json({ data: { challengeId, options } })
        },
      )
      .post(
        "/passkey/login/verify",
        zValidator("json", z.object({ challengeId: z.string(), response: z.any() })),
        async (c) => {
          const { challengeId, response } = c.req.valid("json")
          const challenge = takeChallenge(challengeId)
          if (!challenge) return c.json({ error: "Challenge expired" }, 400)
          const credentialId = (response as AuthenticationResponseJSON).id
          const [passkey] = await db
            .select()
            .from(passkeys)
            .where(eq(passkeys.credentialId, credentialId))
            .limit(1)
          if (!passkey) return c.json({ error: "Unknown passkey" }, 401)
          try {
            const verification = await verifyAuthenticationResponse({
              response: response as AuthenticationResponseJSON,
              expectedChallenge: challenge,
              expectedOrigin: WEBAUTHN_ORIGIN,
              expectedRPID: WEBAUTHN_RP_ID,
              credential: {
                id: passkey.credentialId,
                publicKey: new Uint8Array(Buffer.from(passkey.publicKey, "base64url")),
                counter: passkey.counter,
                transports: passkey.transports as never,
              },
              requireUserVerification: false,
            })
            if (!verification.verified) return c.json({ error: "Verification failed" }, 400)
            await db
              .update(passkeys)
              .set({ counter: verification.authenticationInfo.newCounter })
              .where(eq(passkeys.id, passkey.id))
            const [user] = await db
              .select()
              .from(users)
              .where(eq(users.id, passkey.userId))
              .limit(1)
            if (!user) return c.json({ error: "User not found" }, 401)
            const token = await createSession(db, user.id)
            setSessionCookie(c, token)
            return c.json({ data: publicUser(user) })
          } catch {
            return c.json({ error: "Verification failed" }, 400)
          }
        },
      )

      // ── External OIDC IdP (e.g. Microsoft Entra) ─────────────────────
      // GET /oauth/:provider → 302 to the IdP (501 if not configured via env)
      .get("/oauth/:provider", async (c) => {
        const cfg = getOidcProvider(c.req.param("provider"))
        if (!cfg) {
          return c.json(
            { error: `OAuth provider '${c.req.param("provider")}' is not configured (set OAUTH_${c.req.param("provider").toUpperCase()}_ISSUER/_CLIENT_ID/_CLIENT_SECRET)` },
            501,
          )
        }
        const doc = await getDiscovery(cfg.issuer)
        const state = randomBytes(16).toString("hex")
        setCookie(c, "oauth_state", state, {
          httpOnly: true,
          sameSite: "Lax",
          path: "/",
          domain: cookieDomain(),
          maxAge: 600,
        })
        return c.redirect(buildAuthorizeUrl(doc, cfg, state), 302)
      })
      // GET /oauth/:provider/callback?code&state → exchange, upsert user, session, redirect to app
      .get("/oauth/:provider/callback", async (c) => {
        const cfg = getOidcProvider(c.req.param("provider"))
        if (!cfg) return c.json({ error: "Provider not configured" }, 501)
        const { code, state } = c.req.query()
        const expectedState = getCookie(c, "oauth_state")
        if (!code || !state || !expectedState || !safeEqual(state, expectedState)) {
          return c.json({ error: "Invalid OAuth state" }, 400)
        }
        deleteCookie(c, "oauth_state", { path: "/" })
        try {
          const doc = await getDiscovery(cfg.issuer)
          const tokens = await exchangeCode(doc, cfg, code)
          const info = await fetchUserinfo(doc, tokens.access_token)
          const email = (info.email ?? "").toLowerCase()
          if (!email) return c.json({ error: "IdP did not return an email" }, 400)

          const [account] = await db
            .select()
            .from(oauthAccounts)
            .where(
              and(
                eq(oauthAccounts.provider, cfg.name),
                eq(oauthAccounts.providerAccountId, info.sub),
              ),
            )
            .limit(1)

          let user: User | undefined
          if (account) {
            const [u] = await db.select().from(users).where(eq(users.id, account.userId)).limit(1)
            user = u
          }
          if (!user) {
            const [u] = await db
              .select()
              .from(users)
              .where(eq(users.email, email))
              .limit(1)
            user = u
          }
          if (!user) {
            const [created] = await db
              .insert(users)
              .values({
                email,
                name: info.name ?? email.split("@")[0] ?? email,
                passwordHash: hashPassword(randomBytes(32).toString("hex")),
              })
              .returning()
            if (!created) return c.json({ error: "Failed to create user" }, 500)
            await createPersonalOrg(db, created)
            user = created
          }
          if (!account) {
            await db.insert(oauthAccounts).values({
              userId: user.id,
              provider: cfg.name,
              providerAccountId: info.sub,
              email,
              name: info.name ?? null,
            })
          }
          const sessionToken = await createSession(db, user.id)
          setSessionCookie(c, sessionToken)
          return c.redirect(APP_URL, 302)
        } catch (err) {
          console.error("OAuth callback failed:", err)
          return c.json({ error: "OAuth sign-in failed" }, 500)
        }
      })
  )
}
