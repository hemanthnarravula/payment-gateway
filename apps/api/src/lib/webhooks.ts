import { createHmac, randomBytes } from "node:crypto"
import { lookup as dnsLookup } from "node:dns/promises"

import { and, desc, eq, sql } from "drizzle-orm"

import { db } from "../db"
import { webhookDeliveries, webhookEndpoints } from "../db/schema"
import { decryptCredentials } from "./crypto"

export type WebhookEventType =
  | "payment.succeeded"
  | "payment.failed"
  | "payment.refunded"
  | "checkout.session.expired"
  | "payment.authorized"
  | "charge.dispute.created"
  | "payout.paid"
  | "webhook.test"

export type WebhookEvent = {
  id: string
  type: WebhookEventType
  created: string
  data: { object: unknown }
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata",
])

/** Webhook URLs must be http(s) and must not target loopback/private/link-local ranges (SSRF guard). */
export function isSafeWebhookUrl(raw: string): boolean {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "")
  if (BLOCKED_HOSTNAMES.has(host)) return false
  if (host.endsWith(".local") || host.endsWith(".internal")) return false
  // IPv4: loopback / private / link-local / unspecified
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
    if (a === 127 || a === 0 || a === 10) return false
    if (a === 172 && b >= 16 && b <= 31) return false
    if (a === 192 && b === 168) return false
    if (a === 169 && b === 254) return false
    if (a >= 224) return false
  }
  // IPv6 loopback / unspecified / link-local
  if (host === "::1" || host === "::" || host.startsWith("fe80") || host.startsWith("fc") || host.startsWith("fd")) return false
  return true
}

/** True if the IP literal/hostname is loopback, private, link-local, or unspecified. */
export function isPrivateAddress(ip: string): boolean {
  if (ip === "::1" || ip === "::" || ip.startsWith("fe80") || ip.startsWith("fc") || ip.startsWith("fd")) return true
  const v4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return a === 0 || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224
  }
  return false
}

let lookupImpl: typeof dnsLookup = dnsLookup
/** Test hook. */
export function setDnsLookup(f: typeof dnsLookup | null): void {
  lookupImpl = f ?? dnsLookup
}

/** Resolve the hostname and reject if ANY resolved address is internal (DNS-rebinding guard). */
export async function resolvesToPublicIp(raw: string): Promise<boolean> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  const host = url.hostname.replace(/^\[|\]$/g, "")
  if (isPrivateAddress(host)) return false
  if (!host.includes(".") && !host.includes(":")) return false // bare names can't be public
  try {
    const addresses = await lookupImpl(host, { all: true })
    return addresses.length > 0 && addresses.every((a) => !isPrivateAddress(a.address))
  } catch {
    return false // unresolvable → reject
  }
}

export function newEventId(): string {
  return `evt_${randomBytes(12).toString("hex")}`
}

export function signPayload(secret: string, payload: string): string {
  const t = Math.floor(Date.now() / 1000)
  const signed = `${t}.${payload}`
  const v1 = createHmac("sha256", secret).update(signed, "utf8").digest("hex")
  return `t=${t},v1=${v1}`
}

/** Fire an event to all active endpoints of the org that subscribe to it. Fire-and-forget with retries. */
export function fireWebhooks(orgId: string | null, type: WebhookEventType, data: unknown): void {
  if (!orgId) return
  const event: WebhookEvent = {
    id: newEventId(),
    type,
    created: new Date().toISOString(),
    data: { object: data },
  }
  void deliverEvent(orgId, event).catch((err) => {
    console.error("[webhooks] delivery error:", err)
  })
}

/** Send a synthetic `webhook.test` event to one endpoint only (dashboard "send test"). */
export function fireTestEvent(endpointId: string): void {
  void (async () => {
    const [endpoint] = await db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, endpointId))
      .limit(1)
    if (!endpoint || !endpoint.active) return
    const event: WebhookEvent = {
      id: newEventId(),
      type: "webhook.test",
      created: new Date().toISOString(),
      data: { object: { endpointId, note: "Test event from the dashboard" } },
    }
    const payload = JSON.stringify(event)
    const secret = decryptCredentials(endpoint.secret) as { secret: string }
    await deliverWithRetry(endpoint.id, endpoint.url, secret.secret, event, payload)
  })().catch((err) => {
    console.error("[webhooks] test delivery error:", err)
  })
}

let fetchImpl: typeof fetch = fetch
/** Test hook. */
export function setWebhookFetch(f: typeof fetch | null) {
  fetchImpl = f ?? fetch
}

async function deliverEvent(orgId: string, event: WebhookEvent): Promise<void> {
  const endpoints = await db
    .select()
    .from(webhookEndpoints)
    .where(and(eq(webhookEndpoints.orgId, orgId), eq(webhookEndpoints.active, true)))
  const payload = JSON.stringify(event)
  for (const endpoint of endpoints) {
    if (!endpoint.events.includes(event.type) && !endpoint.events.includes("*")) continue
    const secret = decryptCredentials(endpoint.secret) as { secret: string }
    await deliverWithRetry(endpoint.id, endpoint.url, secret.secret, event, payload)
  }
}

const MAX_ATTEMPTS = 3
/** Auto-disable an endpoint after this many consecutive failed deliveries (Stripe-style). */
export const AUTO_DISABLE_AFTER = 5

async function deliverWithRetry(
  endpointId: string,
  url: string,
  secret: string,
  event: WebhookEvent,
  payload: string,
): Promise<void> {
  let attempts = 0
  let status: number | null = null
  let lastError: string | null = null
  while (attempts < MAX_ATTEMPTS) {
    attempts++
    try {
      // Re-validate at delivery time (creation-time check is TOCTOU / rebinding-prone):
      // static SSRF guard + DNS resolution must not yield any internal address.
      if (!isSafeWebhookUrl(url) || !(await resolvesToPublicIp(url))) {
        lastError = "blocked: URL resolves to a non-public address"
        break
      }
      const res = await fetchImpl(url, {
        method: "POST",
        // never follow redirects — a public URL 302ing to an internal IP must not be fetched
        redirect: "manual",
        headers: {
          "content-type": "application/json",
          "x-pg-event": event.type,
          "x-pg-delivery": event.id,
          "x-pg-signature": signPayload(secret, payload),
        },
        body: payload,
      })
      status = res.status
      if (res.status >= 300 && res.status < 400) {
        lastError = `HTTP ${res.status} (redirects not followed)`
        await recordDelivery(endpointId, event, "failed", attempts, status, lastError)
        await updateEndpointHealth(endpointId, false)
        return
      }
      if (res.ok) {
        await recordDelivery(endpointId, event, "success", attempts, status, null)
        await updateEndpointHealth(endpointId, true)
        return
      }
      lastError = `HTTP ${res.status}`
    } catch (err) {
      lastError = err instanceof Error ? err.message : "network error"
    }
    await new Promise((r) => setTimeout(r, 250 * attempts)) // backoff
  }
  await recordDelivery(endpointId, event, "failed", attempts, status, lastError)
  await updateEndpointHealth(endpointId, false)
}

/** Track consecutive failures per endpoint; auto-disable after AUTO_DISABLE_AFTER. */
async function updateEndpointHealth(endpointId: string, ok: boolean): Promise<void> {
  const [endpoint] = await db
    .select()
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.id, endpointId))
    .limit(1)
  if (!endpoint) return
  const failures = ok ? 0 : endpoint.consecutiveFailures + 1
  const disable = failures >= AUTO_DISABLE_AFTER && endpoint.active
  await db
    .update(webhookEndpoints)
    .set({
      consecutiveFailures: failures,
      lastDeliveryAt: new Date(),
      lastDeliveryStatus: ok ? "success" : "failed",
      active: disable ? false : endpoint.active,
      updatedAt: new Date(),
    })
    .where(eq(webhookEndpoints.id, endpointId))
  if (disable) {
    console.warn(
      `[webhooks] endpoint ${endpointId} auto-disabled after ${failures} consecutive failures`,
    )
  }
}

async function recordDelivery(
  endpointId: string,
  event: WebhookEvent,
  status: "pending" | "success" | "failed",
  attempts: number,
  responseStatus: number | null,
  lastError: string | null,
): Promise<void> {
  await db.insert(webhookDeliveries).values({
    endpointId,
    eventId: event.id,
    eventType: event.type,
    payload: event as unknown as Record<string, unknown>,
    status,
    attempts,
    responseStatus,
    lastError,
  })
}

/**
 * Re-send a stored delivery's payload to its endpoint (dashboard "redeliver").
 * Records a fresh delivery row with the same event id.
 */
export function redeliver(deliveryId: string): void {
  void (async () => {
    const [row] = await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.id, deliveryId))
      .limit(1)
    if (!row) return
    const [endpoint] = await db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, row.endpointId))
      .limit(1)
    if (!endpoint || !endpoint.active) return
    const event = row.payload as unknown as WebhookEvent
    const payload = JSON.stringify(event)
    const secret = decryptCredentials(endpoint.secret) as { secret: string }
    await deliverWithRetry(endpoint.id, endpoint.url, secret.secret, event, payload)
  })().catch((err) => {
    console.error("[webhooks] redeliver error:", err)
  })
}

/** Recent deliveries for the dashboard (org-scoped, paginated). */
export async function listDeliveries(orgId: string, limit = 25, offset = 0) {
  const base = db
    .select()
    .from(webhookDeliveries)
    .innerJoin(webhookEndpoints, eq(webhookDeliveries.endpointId, webhookEndpoints.id))
    .where(eq(webhookEndpoints.orgId, orgId))
  const rows = await base.orderBy(desc(webhookDeliveries.createdAt)).limit(limit).offset(offset)
  const [total] = await db
    .select({ count: sql<number>`count(*)` })
    .from(webhookDeliveries)
    .innerJoin(webhookEndpoints, eq(webhookDeliveries.endpointId, webhookEndpoints.id))
    .where(eq(webhookEndpoints.orgId, orgId))
  return { rows, total: Number(total?.count ?? rows.length) }
}
