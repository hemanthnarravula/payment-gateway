"use client"

import Link from "next/link"
import { useEffect, useState } from "react"

import { PasskeyRegisterButton } from "@/components/passkey"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"

type Me = { id: string; email: string; name: string }

export default function AuthHomePage() {
  const [me, setMe] = useState<Me | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetch("/api/auth/me")
      .then(async (res) =>
        res.ok ? ((await res.json()) as { data: Me }) : null
      )
      .then((body) => setMe(body?.data ?? null))
      .catch(() => setMe(null))
      .finally(() => setLoading(false))
  }, [])

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" })
    setMe(null)
  }

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Acme Payments</CardTitle>
          <CardDescription>
            Account access for the payment gateway.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {loading ? (
            <p className="text-sm text-muted-foreground">Checking session…</p>
          ) : me ? (
            <>
              <p className="text-sm">
                Signed in as <span className="font-medium">{me.email}</span>
              </p>
              <Button onClick={() => window.location.assign(APP_URL)}>
                Go to the app
              </Button>
              <PasskeyRegisterButton />
              <Button variant="outline" onClick={logout}>
                Sign out
              </Button>
            </>
          ) : (
            <>
              <Button nativeButton={false} render={<Link href="/login" />}>
                Sign in
              </Button>
              <Button
                variant="outline"
                nativeButton={false}
                render={<Link href="/signup" />}
              >
                Create account
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  )
}
