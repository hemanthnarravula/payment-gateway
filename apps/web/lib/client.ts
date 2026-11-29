"use client"

/**
 * Client-side fetch wrapper for same-origin /api/* calls. On 401 (expired or
 * missing session) it bounces to the SSO authorize flow, which sends the user
 * to the login page (or straight back if a fresh session exists) — instead of
 * surfacing a bare "Unauthorized" toast.
 */
export async function apiFetch(
  path: string,
  init?: RequestInit
): Promise<Response> {
  const res = await fetch(path, init)
  if (res.status === 401) {
    const authorize = new URL("/api/auth/sso/authorize", window.location.origin)
    authorize.searchParams.set("client_id", "web")
    authorize.searchParams.set("redirect_uri", window.location.href)
    authorize.searchParams.set("state", window.location.pathname)
    window.location.href = authorize.toString()
  }
  return res
}
