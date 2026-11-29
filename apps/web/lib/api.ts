import { headers } from "next/headers"

import type { PaymentStatus } from "@workspace/ui/lib/format"

export type TransactionStatus = PaymentStatus

export type PaymentMethod =
  "card" | "apple_pay" | "google_pay" | "paypal" | "bank_transfer" | "crypto"

export type Transaction = {
  id: string
  amount: number
  currency: string
  status: TransactionStatus
  paymentMethod: PaymentMethod
  customerEmail: string
  description: string | null
  providerReference: string | null
  metadata: Record<string, unknown> | null
  createdAt: string
  updatedAt: string
}

const API_URL = process.env.API_URL ?? "http://localhost:3001"

/** Server-side fetch straight from the Hono API, forwarding the session cookie. */
async function apiFetch<T>(path: string): Promise<T> {
  const cookie = (await headers()).get("cookie") ?? ""
  const res = await fetch(`${API_URL}${path}`, {
    cache: "no-store",
    headers: { cookie },
  })
  if (!res.ok) {
    throw new Error(`API ${path} responded ${res.status}`)
  }
  return (await res.json()) as T
}

export async function getTransactions(): Promise<Transaction[]> {
  const body = await apiFetch<{ data: Transaction[] }>("/api/transactions")
  return body.data
}

export type TransactionsPageData = {
  transactions: Transaction[]
  total: number
}

export async function getTransactionsPage(opts: {
  limit: number
  offset: number
  q?: string
  status?: string
  currency?: string
}): Promise<TransactionsPageData> {
  const params = new URLSearchParams({
    limit: String(opts.limit),
    offset: String(opts.offset),
  })
  if (opts.q) params.set("q", opts.q)
  if (opts.status) params.set("status", opts.status)
  if (opts.currency) params.set("currency", opts.currency)
  const body = await apiFetch<{ data: Transaction[]; count: number }>(
    `/api/transactions?${params}`
  )
  return { transactions: body.data, total: body.count }
}

// ── Organizations, members, API keys ────────────────────────────────────────

export type Role = "owner" | "admin" | "member"

export type Org = {
  id: string
  name: string
  slug: string
  logoUrl: string | null
  accentColor: string | null
  createdAt: string
  updatedAt: string
}

export type OrgWithRole = { org: Org; role: Role }

export type OrgMember = {
  membership: { id: string; orgId: string; userId: string; role: Role }
  user: { id: string; email: string; name: string }
}

export type OrgDetail = Org & { role: Role; members: OrgMember[] }

export type ApiKeyInfo = {
  id: string
  orgId: string
  name: string
  keyPrefix: string
  scopes: string[]
  lastUsedAt: string | null
  expiresAt: string | null
  createdAt: string
}

export type Me = { id: string; email: string; name: string }

export async function getMe(): Promise<Me> {
  const body = await apiFetch<{ data: Me }>("/api/auth/me")
  return body.data
}

export async function getOrganizations(): Promise<OrgWithRole[]> {
  const body = await apiFetch<{ data: OrgWithRole[] }>("/api/organizations")
  return body.data
}

/**
 * The org a dashboard page should scope to: the `active_org` cookie when set
 * (and still a membership), otherwise the user's first org — same fallback the
 * API's resolveOrgId uses for writes and the sidebar switcher displays.
 */
export async function getActiveOrg(): Promise<OrgWithRole | null> {
  const cookie = (await headers()).get("cookie") ?? ""
  const activeOrgId = /(?:^|;\s*)active_org=([^;]+)/.exec(cookie)?.[1] ?? null
  const orgs = await getOrganizations()
  if (activeOrgId) {
    const found = orgs.find((o) => o.org.id === activeOrgId)
    if (found) return found
  }
  return orgs[0] ?? null
}

export async function getOrganization(id: string): Promise<OrgDetail> {
  const body = await apiFetch<{ data: OrgDetail }>(`/api/organizations/${id}`)
  return body.data
}

export async function getApiKeys(orgId: string): Promise<ApiKeyInfo[]> {
  const body = await apiFetch<{ data: ApiKeyInfo[] }>(
    `/api/keys?orgId=${encodeURIComponent(orgId)}`
  )
  return body.data
}

// ── Checkout sessions (payment links) ──────────────────────────────────────

export type CheckoutSessionInfo = {
  id: string
  transactionId: string
  url: string
  status: TransactionStatus
  amount: number
  currency: string
  customerEmail: string
  description: string | null
  paymentMethod: PaymentMethod
  successUrl: string | null
  cancelUrl: string | null
  createdAt: string
  expiresAt: string
}

export type CheckoutSessionsPage = {
  sessions: CheckoutSessionInfo[]
  total: number
}

export async function getCheckoutSessions(opts: {
  limit: number
  offset: number
  q?: string
  status?: string
}): Promise<CheckoutSessionsPage> {
  const params = new URLSearchParams({
    limit: String(opts.limit),
    offset: String(opts.offset),
  })
  if (opts.q) params.set("q", opts.q)
  if (opts.status) params.set("status", opts.status)
  const body = await apiFetch<{ data: CheckoutSessionInfo[]; count: number }>(
    `/api/checkout/sessions?${params}`
  )
  return { sessions: body.data, total: body.count }
}

// ── Audit log ───────────────────────────────────────────────────────────────

export type AuditLogEntry = {
  id: string
  action: string
  actorEmail: string | null
  actorId: string | null
  resourceType: string | null
  resourceId: string | null
  metadata: Record<string, unknown> | null
  ip: string | null
  createdAt: string
}

export async function getAuditLogs(
  orgId: string,
  limit = 50
): Promise<AuditLogEntry[]> {
  const body = await apiFetch<{ data: AuditLogEntry[] }>(
    `/api/audit-logs?orgId=${encodeURIComponent(orgId)}&limit=${limit}`
  )
  return body.data
}

// ── Dashboard stats + customers ─────────────────────────────────────────────

export type TransactionStats = {
  byStatus: Record<string, { count: number; volume: Record<string, number> }>
  series: {
    date: string
    counts: Record<string, number>
    volume: Record<string, number>
  }[]
}

export async function getStats(): Promise<TransactionStats> {
  const body = await apiFetch<{ data: TransactionStats }>(
    "/api/transactions/stats"
  )
  return body.data
}

export type CustomerSummary = {
  email: string
  count: number
  succeededCount: number
  failedCount: number
  refundedCount: number
  succeededVolume: Record<string, number>
  lastAt: string
}

export async function getCustomers(): Promise<CustomerSummary[]> {
  const body = await apiFetch<{ data: CustomerSummary[] }>("/api/customers")
  return body.data
}

// ── Auth: sessions (settings page) ──────────────────────────────────────────

export type SessionInfo = {
  id: string
  current: boolean
  createdAt: string
  expiresAt: string
}

export async function getSessions(): Promise<SessionInfo[]> {
  const body = await apiFetch<{ data: SessionInfo[] }>("/api/auth/sessions")
  return body.data
}

// ── Webhooks ────────────────────────────────────────────────────────────────

export type WebhookEndpointInfo = {
  id: string
  orgId: string
  url: string
  events: string[]
  active: boolean
  consecutiveFailures: number
  lastDeliveryAt: string | null
  lastDeliveryStatus: string | null
  createdAt: string
  updatedAt: string
}

export async function getWebhooks(
  orgId: string
): Promise<WebhookEndpointInfo[]> {
  const body = await apiFetch<{ data: WebhookEndpointInfo[] }>(
    `/api/webhooks?orgId=${encodeURIComponent(orgId)}`
  )
  return body.data
}

export type WebhookDeliveryInfo = {
  id: string
  endpointId: string
  eventId: string
  eventType: string
  payload: Record<string, unknown> | null
  status: "pending" | "success" | "failed"
  attempts: number
  responseStatus: number | null
  lastError: string | null
  createdAt: string
}

export type WebhookDeliveriesPage = {
  deliveries: WebhookDeliveryInfo[]
  total: number
}

export async function getWebhookDeliveries(
  orgId: string,
  limit = 25,
  offset = 0
): Promise<WebhookDeliveriesPage> {
  const body = await apiFetch<{ data: WebhookDeliveryInfo[]; count: number }>(
    `/api/webhooks/deliveries?orgId=${encodeURIComponent(orgId)}&limit=${limit}&offset=${offset}`
  )
  return { deliveries: body.data, total: body.count }
}

// ── PSP connections (Cybersource / Adyen credentials per org) ──────────────

export type PspProvider = "cybersource" | "adyen"
export type PspMode = "test" | "live"

/** Public shape — credentials are secret and never sent to the client. */
export type PspConnectionInfo = {
  id: string
  orgId: string
  provider: PspProvider
  name: string
  mode: PspMode
  isDefault: boolean
  credentialFields: string[]
  createdAt: string
  updatedAt: string
}

export async function getPspConnections(
  orgId: string
): Promise<PspConnectionInfo[]> {
  const body = await apiFetch<{ data: PspConnectionInfo[] }>(
    `/api/psp-connections?orgId=${encodeURIComponent(orgId)}`
  )
  return body.data
}

// ── Disputes ────────────────────────────────────────────────────────────────

export type Dispute = {
  id: string
  orgId: string
  transactionId: string
  reason: string
  status: "open" | "won" | "lost"
  amount: number
  currency: string
  providerReference: string | null
  createdAt: string
  updatedAt: string
}

export async function getDisputes(orgId: string): Promise<Dispute[]> {
  const body = await apiFetch<{ data: Dispute[] }>(
    `/api/disputes?orgId=${encodeURIComponent(orgId)}`
  )
  return body.data
}

// ── Saved payment methods ───────────────────────────────────────────────────

export type SavedPaymentMethod = {
  id: string
  customerEmail: string
  brand: string | null
  last4: string | null
  createdAt: string
}

export async function getPaymentMethods(
  orgId: string,
  email?: string
): Promise<SavedPaymentMethod[]> {
  const params = new URLSearchParams({ orgId })
  if (email) params.set("email", email)
  const body = await apiFetch<{ data: SavedPaymentMethod[] }>(
    `/api/payment-methods?${params}`
  )
  return body.data
}

// ── Balance & payouts ───────────────────────────────────────────────────────

export type Balance = {
  orgId: string
  currencies: Record<string, { available: number; pending: number }>
}

export async function getBalance(orgId: string): Promise<Balance> {
  const body = await apiFetch<{ data: Balance }>(
    `/api/balance?orgId=${encodeURIComponent(orgId)}`
  )
  return body.data
}

export type Payout = {
  id: string
  orgId: string
  amount: number
  currency: string
  status: "pending" | "paid" | "failed" | "canceled"
  providerReference: string | null
  createdAt: string
  paidAt: string | null
}

export async function getPayouts(orgId: string): Promise<Payout[]> {
  const body = await apiFetch<{ data: Payout[] }>(
    `/api/payouts?orgId=${encodeURIComponent(orgId)}`
  )
  return body.data
}

// ── Approvals (two-person rule for refunds & payouts) ───────────────────────

export type Approval = {
  id: string
  orgId: string
  kind: "refund" | "payout"
  transactionId: string | null
  payoutId: string | null
  amount: number
  currency: string
  status: "pending" | "approved" | "rejected"
  requestedVia: string
  requestedByEmail: string | null
  decidedByEmail: string | null
  decidedAt: string | null
  createdAt: string
  updatedAt: string
}

export async function getApprovals(
  orgId: string,
  status?: "pending" | "approved" | "rejected"
): Promise<Approval[]> {
  const params = new URLSearchParams({ orgId })
  if (status) params.set("status", status)
  const body = await apiFetch<{ data: Approval[] }>(`/api/approvals?${params}`)
  return body.data
}

// ── Help / feedback ─────────────────────────────────────────────────────────

export type FeedbackCategory = "bug" | "idea" | "question" | "other"

export type Feedback = {
  id: string
  orgId: string
  userId: string | null
  email: string
  category: FeedbackCategory
  message: string
  createdAt: string
}

export async function getFeedback(orgId: string): Promise<Feedback[]> {
  const body = await apiFetch<{ data: Feedback[] }>(
    `/api/feedback?orgId=${encodeURIComponent(orgId)}`
  )
  return body.data
}
