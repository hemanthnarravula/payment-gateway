import type { PaymentStatus } from "@workspace/ui/lib/format"

export type CheckoutTransaction = {
  /** Checkout session id — the secret in the /pay/<id> link (≠ transaction id). */
  id: string
  transactionId: string
  amount: number
  currency: string
  status: PaymentStatus
  paymentMethod: string
  customerEmail: string
  description: string | null
  providerReference: string | null
  metadata: Record<string, unknown> | null
  expiresAt: string
  createdAt: string
  /** Merchant URLs set on the session: redirect after payment / on cancel. */
  successUrl: string | null
  cancelUrl: string | null
  /** True when the org's active PSP connection is in test mode. */
  testMode: boolean
  /** Merchant branding (org name / logo / accent color) for the hosted page. */
  brand: {
    name: string
    logoUrl: string | null
    accentColor: string | null
  } | null
}

export type SavedMethod = {
  id: string
  brand: string | null
  last4: string | null
  createdAt: string
}

/** Saved payment methods for the session's customer email (display fields only, no token).
 * Client-side helper — uses the same-origin /api rewrite. */
export async function getSavedMethods(
  sessionId: string,
  email: string
): Promise<SavedMethod[]> {
  const res = await fetch(
    `/api/checkout/${sessionId}/methods?email=${encodeURIComponent(email)}`,
    { cache: "no-store" }
  )
  if (!res.ok) return []
  const body = (await res.json()) as { data: SavedMethod[] }
  return body.data
}

const API_URL = process.env.API_URL ?? "http://localhost:3001"

export type CheckoutView =
  | { kind: "ok"; tx: CheckoutTransaction }
  | { kind: "expired"; cancelUrl: string | null }
  | { kind: "missing" }

/** Server-side fetch of the public checkout payload (no auth — the pay link is the secret). */
export async function getCheckoutTransaction(
  id: string
): Promise<CheckoutView> {
  const res = await fetch(`${API_URL}/api/checkout/${id}`, {
    cache: "no-store",
  })
  if (res.status === 404) return { kind: "missing" }
  if (res.status === 410) {
    const body = (await res.json().catch(() => null)) as {
      cancelUrl?: string | null
    } | null
    return { kind: "expired", cancelUrl: body?.cancelUrl ?? null }
  }
  if (!res.ok) throw new Error(`API responded ${res.status}`)
  const body = (await res.json()) as { data: CheckoutTransaction }
  return { kind: "ok", tx: body.data }
}
