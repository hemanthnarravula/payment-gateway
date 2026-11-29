"use client"

import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser"
import { Fingerprint } from "lucide-react"
import { useState } from "react"

import { Button } from "@workspace/ui/components/button"

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"

export function PasskeyLoginButton() {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function login() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/auth/passkey/login/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      })
      if (!res.ok) throw new Error(`options failed (${res.status})`)
      const { data } = (await res.json()) as {
        data: {
          challengeId: string
          options: PublicKeyCredentialRequestOptionsJSON
        }
      }
      const credential = await startAuthentication({
        optionsJSON: data.options,
      })
      const verify = await fetch("/api/auth/passkey/login/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId: data.challengeId,
          response: credential,
        }),
      })
      if (!verify.ok) {
        const body = await verify.json().catch(() => null)
        throw new Error(body?.error ?? `verify failed (${verify.status})`)
      }
      window.location.assign(APP_URL)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Passkey sign-in failed")
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <Button variant="outline" onClick={login} disabled={busy}>
        <Fingerprint /> {busy ? "…" : "Sign in with passkey"}
      </Button>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

export function PasskeyRegisterButton() {
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function register() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/auth/passkey/register/options", {
        method: "POST",
      })
      if (!res.ok) throw new Error(`options failed (${res.status})`)
      const { data } = (await res.json()) as {
        data: {
          challengeId: string
          options: PublicKeyCredentialCreationOptionsJSON
        }
      }
      const credential = await startRegistration({ optionsJSON: data.options })
      const verify = await fetch("/api/auth/passkey/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId: data.challengeId,
          response: credential,
        }),
      })
      if (!verify.ok) {
        const body = await verify.json().catch(() => null)
        throw new Error(body?.error ?? `verify failed (${verify.status})`)
      }
      setDone(true)
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Passkey registration failed"
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <Button variant="outline" onClick={register} disabled={busy || done}>
        <Fingerprint />{" "}
        {done ? "Passkey added ✓" : busy ? "…" : "Add a passkey"}
      </Button>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
