// In-memory WebAuthn challenge store (single-process dev; move to DB for multi-instance).
const challenges = new Map<string, { challenge: string; expiresAt: number }>()

export const WEBAUTHN_RP_ID = process.env.WEBAUTHN_RP_ID ?? "localhost"
export const WEBAUTHN_RP_NAME = process.env.WEBAUTHN_RP_NAME ?? "Acme Payments"
export const WEBAUTHN_ORIGIN =
  process.env.WEBAUTHN_ORIGIN ?? "http://localhost:3002"

export function storeChallenge(id: string, challenge: string, ttlMs = 5 * 60_000) {
  challenges.set(id, { challenge, expiresAt: Date.now() + ttlMs })
}

export function takeChallenge(id: string): string | null {
  const entry = challenges.get(id)
  challenges.delete(id)
  if (!entry || entry.expiresAt < Date.now()) return null
  return entry.challenge
}
