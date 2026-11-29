import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"

/**
 * Reversible encryption for PSP credentials at rest (AES-256-GCM).
 * Unlike API keys / session tokens (hashed, one-way), PSP secrets must be
 * recoverable to call the PSP — so we encrypt instead of hashing.
 *
 * Key: PSP_CREDENTIALS_KEY env var, 32 bytes hex (64 chars). In dev, if unset,
 * a fixed dev key is used and a warning is logged — never do this in prod.
 */

const ALG = "aes-256-gcm"

function getKey(): Buffer {
  const hex = process.env.PSP_CREDENTIALS_KEY
  if (hex) {
    const key = Buffer.from(hex, "hex")
    if (key.length === 32) return key
    throw new Error("PSP_CREDENTIALS_KEY must be 32 bytes hex (64 chars)")
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("PSP_CREDENTIALS_KEY must be set in production (32-byte hex)")
  }
  console.warn(
    "[psp] PSP_CREDENTIALS_KEY not set — using the built-in DEV key. Set a 32-byte hex key in production.",
  )
  return Buffer.from("dev-only-psp-credentials-key-32b!!", "utf8").subarray(0, 32)
}

export type EncryptedBlob = {
  v: 1
  iv: string
  tag: string
  data: string
}

export function encryptJson(value: unknown): EncryptedBlob {
  const iv = randomBytes(12)
  const cipher = createCipheriv(ALG, getKey(), iv)
  const plaintext = Buffer.from(JSON.stringify(value), "utf8")
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()])
  return {
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  }
}

export function decryptJson(blob: EncryptedBlob): unknown {
  const decipher = createDecipheriv(ALG, getKey(), Buffer.from(blob.iv, "base64"))
  decipher.setAuthTag(Buffer.from(blob.tag, "base64"))
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(blob.data, "base64")),
    decipher.final(),
  ])
  return JSON.parse(plaintext.toString("utf8"))
}

/** True if the stored value is an encrypted envelope (vs legacy plaintext). */
export function isEncryptedBlob(value: unknown): value is EncryptedBlob {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as EncryptedBlob).v === 1 &&
    typeof (value as EncryptedBlob).data === "string"
  )
}

/** Decrypt an encrypted envelope; pass through legacy plaintext rows (dev DB). */
export function decryptCredentials(value: unknown): Record<string, unknown> {
  if (isEncryptedBlob(value)) return decryptJson(value) as Record<string, unknown>
  return (value ?? {}) as Record<string, unknown>
}
