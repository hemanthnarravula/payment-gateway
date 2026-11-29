// Generic OIDC (authorization code flow) used for external IdPs such as Microsoft Entra.
// Configure a provider via env: OAUTH_<NAME>_ISSUER / _CLIENT_ID / _CLIENT_SECRET / _REDIRECT_URI
// e.g. OAUTH_ENTRA_ISSUER=https://login.microsoftonline.com/<tenant>/v2.0

export type OidcProviderConfig = {
  name: string
  issuer: string
  clientId: string
  clientSecret: string
  redirectUri: string
  scope: string
}

export function getOidcProvider(name: string): OidcProviderConfig | null {
  const prefix = `OAUTH_${name.toUpperCase()}_`
  const issuer = process.env[`${prefix}ISSUER`]
  const clientId = process.env[`${prefix}CLIENT_ID`]
  const clientSecret = process.env[`${prefix}CLIENT_SECRET`]
  if (!issuer || !clientId || !clientSecret) return null
  return {
    name,
    issuer: issuer.replace(/\/$/, ""),
    clientId,
    clientSecret,
    redirectUri:
      process.env[`${prefix}REDIRECT_URI`] ??
      `http://localhost:3001/api/auth/oauth/${name}/callback`,
    scope: process.env[`${prefix}SCOPE`] ?? "openid email profile",
  }
}

type DiscoveryDoc = {
  authorization_endpoint: string
  token_endpoint: string
  userinfo_endpoint: string
}

export async function getDiscovery(issuer: string): Promise<DiscoveryDoc> {
  const res = await fetch(`${issuer}/.well-known/openid-configuration`)
  if (!res.ok) throw new Error(`OIDC discovery failed: ${res.status}`)
  return (await res.json()) as DiscoveryDoc
}

export function buildAuthorizeUrl(
  doc: DiscoveryDoc,
  cfg: OidcProviderConfig,
  state: string,
): string {
  const url = new URL(doc.authorization_endpoint)
  url.searchParams.set("client_id", cfg.clientId)
  url.searchParams.set("redirect_uri", cfg.redirectUri)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", cfg.scope)
  url.searchParams.set("state", state)
  return url.toString()
}

export async function exchangeCode(
  doc: DiscoveryDoc,
  cfg: OidcProviderConfig,
  code: string,
): Promise<{ access_token: string }> {
  const res = await fetch(doc.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      redirect_uri: cfg.redirectUri,
    }),
  })
  if (!res.ok) throw new Error(`OIDC token exchange failed: ${res.status}`)
  return (await res.json()) as { access_token: string }
}

export async function fetchUserinfo(
  doc: DiscoveryDoc,
  accessToken: string,
): Promise<{ sub: string; email?: string; name?: string }> {
  const res = await fetch(doc.userinfo_endpoint, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!res.ok) throw new Error(`OIDC userinfo failed: ${res.status}`)
  return (await res.json()) as { sub: string; email?: string; name?: string }
}
