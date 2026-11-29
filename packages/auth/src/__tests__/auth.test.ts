import assert from "node:assert/strict"
import { randomBytes, scryptSync } from "node:crypto"
import { describe, it } from "node:test"
import { createHash } from "node:crypto"

import {
  createSessionToken,
  extractBearer,
  generateApiKey,
  hashPassword,
  hashToken,
  verifyPassword,
} from "../index"

describe("password (scrypt)", () => {
  it("verifies a correct password and rejects a wrong one", () => {
    const stored = hashPassword("supersecret1")
    assert.match(stored, /^[0-9a-f]{32}:[0-9a-f]{128}$/)
    assert.equal(verifyPassword("supersecret1", stored), true)
    assert.equal(verifyPassword("wrong", stored), false)
  })

  it("rejects malformed stored hashes", () => {
    assert.equal(verifyPassword("x", "not-a-hash"), false)
    assert.equal(verifyPassword("x", ""), false)
  })

  it("produces a different salt per hash", () => {
    assert.notEqual(hashPassword("same"), hashPassword("same"))
  })
})

describe("api keys", () => {
  it("generates pg_live_ keys with prefix and sha-256 hash (raw not stored)", () => {
    const { raw, prefix, hash } = generateApiKey()
    assert.ok(raw.startsWith("pg_live_"))
    assert.equal(prefix, raw.slice(0, 16))
    assert.equal(hash, createHash("sha256").update(raw).digest("hex"))
    assert.notEqual(hash, raw)
  })

  it("extractBearer parses only Bearer tokens", () => {
    assert.equal(extractBearer("Bearer pg_live_abc"), "pg_live_abc")
    assert.equal(extractBearer("Basic abc"), null)
    assert.equal(extractBearer(undefined), null)
  })
})

describe("session tokens", () => {
  it("creates unique tokens and hashes them with sha-256", () => {
    const a = createSessionToken()
    const b = createSessionToken()
    assert.notEqual(a, b)
    assert.equal(hashToken(a), createHash("sha256").update(a).digest("hex"))
  })
})

describe("scrypt param embedding", () => {
  it("legacy salt:hash verifies and a param-tagged hash round-trips", () => {
    // legacy format (what existing DB rows have)
    const legacy = hashPassword("hunter2") // default env → legacy 2-field format
    assert.equal(legacy.split(":").length, 2)
    assert.ok(verifyPassword("hunter2", legacy))
    assert.ok(!verifyPassword("wrong", legacy))

    // param-tagged format: salt:N:r:p:hash (simulate by constructing manually)
    const salt = randomBytes(16).toString("hex")
    const hash = scryptSync("hunter2", salt, 64, { N: 1024, r: 8, p: 1 }).toString("hex")
    const tagged = `${salt}:1024:8:1:${hash}`
    assert.ok(verifyPassword("hunter2", tagged))
    assert.ok(!verifyPassword("nope", tagged))
    // garbage → false, not throw
    assert.ok(!verifyPassword("x", "not-a-hash"))
  })
})
