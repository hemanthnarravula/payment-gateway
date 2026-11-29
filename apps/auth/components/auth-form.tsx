"use client"

import Link from "next/link"
import { useState } from "react"

import { PasskeyLoginButton } from "@/components/passkey"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Separator } from "@workspace/ui/components/separator"

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"

type SsoParams = {
  clientId?: string
  redirectUri?: string
  state?: string
}

/** After login, send the user back to the app that started the SSO flow. */
async function redirectAfterAuth(sso: SsoParams) {
  if (sso.clientId && sso.redirectUri) {
    const query = new URLSearchParams({
      client_id: sso.clientId,
      redirect_uri: sso.redirectUri,
    })
    if (sso.state) query.set("state", sso.state)
    const res = await fetch(`/api/auth/sso/resolve?${query}`)
    if (res.ok) {
      const body = (await res.json()) as { data: { redirectTo: string } }
      window.location.assign(body.data.redirectTo)
      return
    }
  }
  window.location.assign(APP_URL)
}

export function AuthForm({
  mode,
  sso = {},
}: {
  mode: "login" | "signup"
  sso?: SsoParams
}) {
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [magicEmail, setMagicEmail] = useState("")
  const [magicSent, setMagicSent] = useState(false)
  const [magicBusy, setMagicBusy] = useState(false)

  const isSignup = mode === "signup"

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isSignup ? { name, email, password } : { email, password }
        ),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(
          body?.error ?? `Sign ${isSignup ? "up" : "in"} failed (${res.status})`
        )
      }
      await redirectAfterAuth(sso)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong")
      setBusy(false)
    }
  }

  async function sendMagicLink(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMagicBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: magicEmail }),
      })
      if (!res.ok) throw new Error(`Request failed (${res.status})`)
      setMagicSent(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send link")
    } finally {
      setMagicBusy(false)
    }
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>
          {isSignup ? "Create your account" : "Welcome back"}
        </CardTitle>
        <CardDescription>
          {isSignup
            ? "Sign up to manage payments on Acme."
            : "Sign in to your Acme account."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          {isSignup && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="name">Name</Label>
              <Input
                id="name"
                required
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              required
              autoComplete="email"
              placeholder="you@acme.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              required
              minLength={isSignup ? 8 : undefined}
              autoComplete={isSignup ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={busy}>
            {busy ? "…" : isSignup ? "Sign up" : "Sign in"}
          </Button>
        </form>

        <div className="flex items-center gap-3">
          <Separator className="flex-1" />
          <span className="text-xs text-muted-foreground">or</span>
          <Separator className="flex-1" />
        </div>

        <PasskeyLoginButton />

        {magicSent ? (
          <p className="text-sm text-muted-foreground">
            Magic link sent to {magicEmail} — check the API console in dev.
          </p>
        ) : (
          <form onSubmit={sendMagicLink} className="flex items-end gap-2">
            <div className="flex flex-1 flex-col gap-1.5">
              <Label htmlFor="magicEmail">Email me a magic link</Label>
              <Input
                id="magicEmail"
                type="email"
                required
                placeholder="you@acme.com"
                value={magicEmail}
                onChange={(e) => setMagicEmail(e.target.value)}
              />
            </div>
            <Button type="submit" variant="outline" disabled={magicBusy}>
              {magicBusy ? "…" : "Send"}
            </Button>
          </form>
        )}

        <p className="text-center text-sm text-muted-foreground">
          {isSignup ? (
            <>
              Already have an account?{" "}
              <Link
                href="/login"
                className="text-primary underline-offset-4 hover:underline"
              >
                Sign in
              </Link>
            </>
          ) : (
            <>
              No account yet?{" "}
              <Link
                href="/signup"
                className="text-primary underline-offset-4 hover:underline"
              >
                Sign up
              </Link>
            </>
          )}
        </p>
      </CardContent>
    </Card>
  )
}
