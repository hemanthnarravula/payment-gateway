import { NextResponse, type NextRequest } from "next/server"

// Pages require a session; unauthenticated users go through the SSO
// authorize endpoint (proxied to the API), which redirects to the auth
// app's /login carrying client_id/redirect_uri/state — or straight back
// here if a session already exists.
export function middleware(req: NextRequest) {
  const session = req.cookies.get("session")
  if (!session) {
    const authorize = new URL("/api/auth/sso/authorize", req.nextUrl.origin)
    authorize.searchParams.set("client_id", "web")
    authorize.searchParams.set("redirect_uri", req.nextUrl.href)
    authorize.searchParams.set("state", req.nextUrl.pathname)
    return NextResponse.redirect(authorize)
  }
  return NextResponse.next()
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
}
