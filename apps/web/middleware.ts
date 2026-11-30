import { NextResponse, type NextRequest } from "next/server"

// Pages require a session. Unauthenticated users go to the SSO authorize
// endpoint (proxied to the API), which redirects to the auth app's /login
// carrying client_id/redirect_uri/state — or straight back here if a session
// already exists.
//
// Exception: on *.vercel.app the session/sso_state cookies cannot cross
// subdomains (vercel.app is a public suffix), so the SSO round-trip can
// never complete. There we send users to this app's own /login page, which
// posts to same-origin /api/auth/login and issues the session cookie on the
// dashboard domain itself. On custom domains (COOKIE_DOMAIN) or localhost
// the SSO flow is used.
export function middleware(req: NextRequest) {
  const session = req.cookies.get("session")
  const { pathname } = req.nextUrl
  if (session || pathname === "/login") {
    return NextResponse.next()
  }
  const host = req.nextUrl.hostname
  const ssoWorks = host === "localhost" || !host.endsWith("vercel.app")
  if (ssoWorks) {
    const authorize = new URL("/api/auth/sso/authorize", req.nextUrl.origin)
    authorize.searchParams.set("client_id", "web")
    authorize.searchParams.set("redirect_uri", req.nextUrl.href)
    authorize.searchParams.set("state", req.nextUrl.pathname)
    return NextResponse.redirect(authorize)
  }
  const login = new URL("/login", req.nextUrl.origin)
  login.searchParams.set("next", pathname)
  return NextResponse.redirect(login)
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
}
