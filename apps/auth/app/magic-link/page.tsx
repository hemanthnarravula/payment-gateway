"use client"

import Link from "next/link"
import { useEffect, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"

export default function MagicLinkPage() {
  const [status, setStatus] = useState<"verifying" | "error">("verifying")
  const [message, setMessage] = useState("Signing you in…")

  useEffect(() => {
    // token arrives in the URL fragment (#token=…) — never sent to any server
    const token = new URLSearchParams(window.location.hash.slice(1)).get(
      "token"
    )
    if (!token) {
      setStatus("error")
      setMessage("Missing token.")
      return
    }
    fetch("/api/auth/magic-link/consume", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          throw new Error(body?.error ?? "Invalid or expired link")
        }
        window.location.assign(APP_URL)
      })
      .catch((err) => {
        setStatus("error")
        setMessage(err instanceof Error ? err.message : "Sign-in failed")
      })
  }, [])

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Magic link</CardTitle>
          <CardDescription>{message}</CardDescription>
        </CardHeader>
        {status === "error" && (
          <CardContent>
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link href="/login" />}
            >
              Back to sign in
            </Button>
          </CardContent>
        )}
      </Card>
    </main>
  )
}
