import type { Context, Next } from "hono"

import type { AuthContext } from "@workspace/auth"

/**
 * API-key scope enforcement. Session users bypass this (full access to their orgs);
 * API keys must carry the scope the route requires (or `*`).
 */

type Rule = { method: "GET" | "*"; path: RegExp; scope: string }

// first match wins — GET rules before wildcard rules
const RULES: Rule[] = [
  { method: "GET", path: /^\/api\/transactions/, scope: "transactions:read" },
  { method: "*", path: /^\/api\/transactions/, scope: "transactions:write" },
  { method: "GET", path: /^\/api\/customers/, scope: "transactions:read" },
  { method: "GET", path: /^\/api\/audit-logs/, scope: "audit:read" },
  { method: "GET", path: /^\/api\/checkout\/sessions/, scope: "transactions:read" },
  { method: "*", path: /^\/api\/checkout\/sessions/, scope: "transactions:write" },
  { method: "GET", path: /^\/api\/webhooks/, scope: "webhooks:read" },
  { method: "*", path: /^\/api\/webhooks/, scope: "webhooks:write" },
  { method: "GET", path: /^\/api\/disputes/, scope: "transactions:read" },
  { method: "*", path: /^\/api\/disputes/, scope: "transactions:write" },
  { method: "GET", path: /^\/api\/payment-methods/, scope: "transactions:read" },
  { method: "*", path: /^\/api\/payment-methods/, scope: "transactions:write" },
  { method: "GET", path: /^\/api\/balance/, scope: "transactions:read" },
  { method: "GET", path: /^\/api\/payouts/, scope: "transactions:read" },
  { method: "*", path: /^\/api\/payouts/, scope: "transactions:write" },
  { method: "GET", path: /^\/api\/approvals/, scope: "transactions:read" },
  { method: "*", path: /^\/api\/approvals/, scope: "transactions:write" },
]

export function requiredScope(method: string, path: string): string | null {
  const m = method.toUpperCase()
  for (const rule of RULES) {
    if (rule.path.test(path) && (rule.method === "*" || rule.method === m)) return rule.scope
  }
  return null
}

export function enforceApiKeyScopes() {
  return async (c: Context<{ Variables: AuthContext }>, next: Next) => {
    const apiKey = c.get("apiKey")
    if (!apiKey) return next() // session user or public route
    const scope = requiredScope(c.req.method, new URL(c.req.url).pathname)
    if (!scope) return next()
    const scopes = (apiKey.scopes as string[] | undefined) ?? []
    if (!scopes.includes(scope) && !scopes.includes("*")) {
      return c.json({ error: `API key is missing the "${scope}" scope` }, 403)
    }
    return next()
  }
}
