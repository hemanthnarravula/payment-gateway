/**
 * In-memory sliding-window rate limiter (single-process dev/edge-safe enough
 * for the hosted checkout; swap for Redis in multi-instance deploys).
 */

type Bucket = { count: number; resetAt: number }
const buckets = new Map<string, Bucket>()

export type RateLimitResult = {
  allowed: boolean
  limit: number
  remaining: number
  /** Seconds until the window resets (when limited). */
  retryAfter: number
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): RateLimitResult {
  const bucket = buckets.get(key)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, limit, remaining: limit - 1, retryAfter: 0 }
  }
  bucket.count += 1
  if (bucket.count > limit) {
    return {
      allowed: false,
      limit,
      remaining: 0,
      retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    }
  }
  return {
    allowed: true,
    limit,
    remaining: limit - bucket.count,
    retryAfter: 0,
  }
}

/** Test hook. */
export function resetRateLimits(): void {
  buckets.clear()
}

// opportunistic cleanup so the map doesn't grow forever
setInterval(() => {
  const now = Date.now()
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key)
  }
}, 60_000).unref()

/** Best-effort client IP: last x-forwarded-for hop (behind a proxy) else the socket address. */
export function clientIp(c: { req: { header: (name: string) => string | undefined; url: string }; env?: unknown }): string {
  const xff = c.req.header("x-forwarded-for")
  if (xff) return xff.split(",").map((s) => s.trim()).filter(Boolean).pop()! // last hop = added by our trusted proxy; earlier hops are client-controlled
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined
  return env?.incoming?.socket?.remoteAddress ?? "unknown"
}

/** Max card-payment attempts per checkout session per window, per client IP. */
export const PAY_ATTEMPT_LIMIT = 10
export const PAY_WINDOW_MS = 10 * 60 * 1000

export function payAttemptKey(sessionId: string, ip: string): string {
  return `pay:${sessionId}:${ip}`
}
