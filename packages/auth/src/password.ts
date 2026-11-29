import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto"

const KEY_LENGTH = 64
// Defaults match the original format; override via env (e.g. SCRYPT_N=32768) — when non-default,
// params are embedded in the hash string so old hashes keep verifying.
const N = Number(process.env.SCRYPT_N ?? 16384)
const R = Number(process.env.SCRYPT_R ?? 8)
const P = Number(process.env.SCRYPT_P ?? 1)

/** scrypt hash in `salt:hash` (legacy) or `salt:N:r:p:hash` hex format. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex")
  const hash = scryptSync(password, salt, KEY_LENGTH, { N, r: R, p: P }).toString("hex")
  if (N === 16384 && R === 8 && P === 1) return `${salt}:${hash}`
  return `${salt}:${N}:${R}:${P}:${hash}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":")
  const legacy = parts.length === 2
  const salt = parts[0]!
  const hash = legacy ? parts[1]! : parts[4]!
  const n = legacy ? 16384 : Number(parts[1])
  const r = legacy ? 8 : Number(parts[2])
  const p = legacy ? 1 : Number(parts[3])
  if (!salt || !hash || !Number.isFinite(n) || !Number.isFinite(r) || !Number.isFinite(p)) return false
  const expected = Buffer.from(hash, "hex")
  const candidate = scryptSync(password, salt, KEY_LENGTH, { N: n, r, p })
  return candidate.length === expected.length && timingSafeEqual(candidate, expected)
}
