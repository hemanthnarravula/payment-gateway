/**
 * @workspace/sdk — Node SDK for the Acme payment gateway.
 *
 * Zero runtime dependencies (uses global `fetch`, Node >= 18). Authenticate
 * with a `pg_live_…` API key created in the dashboard (or `POST /api/keys`).
 *
 * ```ts
 * import { PgClient } from "@workspace/sdk"
 *
 * const pg = new PgClient({ apiKey: process.env.PG_API_KEY! })
 *
 * // Stripe-style: one call creates the checkout session (and the payment behind it)
 * const session = await pg.checkout.sessions.create({
 *   amount: 25.0,
 *   currency: "USD",
 *   customerEmail: "buyer@example.com",
 *   description: "Order #1042",
 * })
 * // session.id  → checkout session id (≠ transaction id)
 * // session.url → "https://checkout.acme.test/pay/<session.id>" — send this to the customer
 *
 * // Check payment status (public — the session id is the secret)
 * const status = await pg.checkout.sessions.get(session.id)
 * console.log(status.status) // "pending" → "succeeded" | "failed" | …
 *
 * // Transactions CRUD (org-scoped to the API key's org) still available for the dashboard
 * const list = await pg.transactions.list({ status: "succeeded" })
 * ```
 */

export type PaymentMethod =
  | "card"
  | "apple_pay"
  | "google_pay"
  | "paypal"
  | "bank_transfer"
  | "crypto"

export type TransactionStatus =
  | "pending"
  | "processing"
  | "succeeded"
  | "failed"
  | "refunded"
  | "canceled"
  | "expired"
  | "requires_capture"

export type Transaction = {
  id: string
  orgId: string | null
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

export type CreateTransactionInput = {
  amount: number
  currency?: string
  status?: TransactionStatus
  paymentMethod: PaymentMethod
  customerEmail: string
  description?: string
  providerReference?: string
  metadata?: Record<string, unknown>
  /** Org to create in — any org the API key's owner belongs to (session callers).
   * API keys are always scoped to their own org; this is ignored for them. */
  orgId?: string
}

export type ListTransactionsQuery = {
  status?: TransactionStatus
  currency?: string
  /** Page size (1–100, default 20). */
  limit?: number
  /** Offset into the result set (default 0). */
  offset?: number
  /** Free-text search over customer email and description. */
  q?: string
}

export type WebhookEndpoint = {
  id: string
  orgId: string
  url: string
  events: string[]
  active: boolean
  createdAt: string
  updatedAt: string
}

export type WebhookDelivery = {
  id: string
  endpointId: string
  eventId: string
  eventType: string
  status: "pending" | "success" | "failed"
  attempts: number
  responseStatus: number | null
  lastError: string | null
  createdAt: string
}

export type CreateWebhookInput = {
  /** Optional — defaults to the API key's org. */
  orgId?: string
  url: string
  events: string[]
  active?: boolean
}

/** Dashboard stats: counts + volume per status/currency and a 30-day daily series. */
export type TransactionStats = {
  byStatus: Record<string, { count: number; volume: Record<string, number> }>
  series: { date: string; counts: Record<string, number>; volume: Record<string, number> }[]
}

/** A customer derived from transactions (grouped by email). */
export type CustomerSummary = {
  email: string
  count: number
  succeededCount: number
  failedCount: number
  refundedCount: number
  succeededVolume: Record<string, number>
  lastAt: string
}

/** A dispute (chargeback) raised against a transaction. */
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

/** A saved payment method (vaulted card) for a customer. The PSP token is never returned. */
export type PaymentMethodRecord = {
  id: string
  customerEmail: string
  brand: string | null
  last4: string | null
  createdAt: string
}

/** Available + pending balance per currency for an org. */
export type Balance = {
  orgId: string
  currencies: Record<string, { available: number; pending: number }>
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

/** A pending/decided approval request (two-person rule for refunds & payouts). */
export type Approval = {
  id: string
  orgId: string
  kind: "refund" | "payout"
  transactionId: string | null
  payoutId: string | null
  amount: number
  currency: string
  status: "pending" | "approved" | "rejected"
  requestedBy: string | null
  requestedVia: string
  decidedBy: string | null
  decidedAt: string | null
  createdAt: string
  updatedAt: string
}

/** Refund request: POST /refund only opens a pending approval (202); approve it via approvals. */
export type RefundRequest = { approval: Approval; transaction: Transaction }

/** Payout request: the payout stays pending until the approval is approved. */
export type PayoutRequest = { payout: Payout; approval: Approval }

export type CreateCheckoutSessionInput = {
  amount: number
  currency?: string
  customerEmail: string
  description?: string
  /** Payment method offered on the hosted page. Default `card`. */
  paymentMethod?: PaymentMethod
  /** "manual" = authorize only, capture later via `transactions.capture`. Default "auto". */
  capture?: "auto" | "manual"
  metadata?: Record<string, unknown>
  /** Browser redirected here after a successful payment (`?session_id=<id>` appended). */
  successUrl?: string
  /** Browser sent here when the customer cancels or the link expires. */
  cancelUrl?: string
  /** Org to create the transaction in — any org the caller belongs to. */
  orgId?: string
}

/** Merchant branding shown on the hosted checkout page. */
export type CheckoutBrand = {
  name: string
  logoUrl: string | null
  accentColor: string | null
}

/** A hosted checkout session. `id` is the secret in the pay URL, NOT the transaction id. */
export type CheckoutSession = {
  id: string
  transactionId: string
  url: string
  createdAt: string
  expiresAt: string
}

/** Public payload served to the customer at /pay/<id>. */
export type CheckoutSessionPublic = {
  id: string
  transactionId: string
  amount: number
  currency: string
  status: TransactionStatus
  paymentMethod: string
  customerEmail: string
  description: string | null
  providerReference: string | null
  metadata: Record<string, unknown> | null
  expiresAt: string
  createdAt: string
  brand: CheckoutBrand | null
}

export class PgApiError extends Error {
  readonly status: number
  readonly data: unknown

  constructor(status: number, data: unknown, message: string) {
    super(message)
    this.name = "PgApiError"
    this.status = status
    this.data = data
  }
}

export type PgClientOptions = {
  /** `pg_live_…` API key (sent as `Authorization: Bearer …`). */
  apiKey: string
  /** API base URL. Default `http://localhost:3001`. */
  baseUrl?: string
  /**
   * Hosted checkout base URL used to build `session.url` (`<checkoutUrl>/pay/<id>`).
   * Default `http://localhost:3003`.
   */
  checkoutUrl?: string
  /** Custom fetch implementation (defaults to global fetch). */
  fetch?: typeof fetch
}

type Envelope<T> = { data: T }

class Http {
  private readonly baseUrl: string
  private readonly apiKey: string
  private readonly fetchImpl: typeof fetch

  constructor(baseUrl: string, apiKey: string, fetchImpl: typeof fetch) {
    this.baseUrl = baseUrl.replace(/\/$/, "")
    this.apiKey = apiKey
    this.fetchImpl = fetchImpl
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = (await res.json().catch(() => null)) as (Envelope<T> & {
      error?: string
    }) | null
    if (!res.ok) {
      const message =
        (data && "error" in data && data.error) || `Request failed (${res.status})`
      throw new PgApiError(res.status, data, String(message))
    }
    return (data as Envelope<T>).data
  }
}

class TransactionsResource {
  private readonly http: Http

  constructor(http: Http) {
    this.http = http
  }

  list(query: ListTransactionsQuery = {}): Promise<Transaction[]> {
    const params = new URLSearchParams()
    if (query.status) params.set("status", query.status)
    if (query.currency) params.set("currency", query.currency.toUpperCase())
    if (query.limit !== undefined) params.set("limit", String(query.limit))
    if (query.offset !== undefined) params.set("offset", String(query.offset))
    if (query.q) params.set("q", query.q)
    const qs = params.size > 0 ? `?${params.toString()}` : ""
    return this.http.request<Transaction[]>("GET", `/api/transactions${qs}`)
  }

  get(id: string): Promise<Transaction> {
    return this.http.request<Transaction>("GET", `/api/transactions/${id}`)
  }

  create(input: CreateTransactionInput, opts?: { idempotencyKey?: string }): Promise<Transaction> {
    return this.http.request<Transaction>(
      "POST",
      "/api/transactions",
      input,
      opts?.idempotencyKey ? { "idempotency-key": opts.idempotencyKey } : undefined,
    )
  }

  /** Request a refund of a succeeded transaction — full by default, or partial via `amount`.
   * Two-person rule: returns 202 with a pending approval; the refund executes when an
   * owner/admin approves it (`approvals.approve`). → 409 if not succeeded / amount too high. */
  refund(id: string, opts?: { amount?: number }): Promise<RefundRequest> {
    return this.http.request<RefundRequest>(
      "POST",
      `/api/transactions/${id}/refund`,
      opts?.amount !== undefined ? { amount: opts.amount } : {},
    )
  }

  /** Capture a `requires_capture` (authorized) transaction → `succeeded`.
   * → 409 if the transaction is not awaiting capture. */
  capture(id: string): Promise<Transaction> {
    return this.http.request<Transaction>("POST", `/api/transactions/${id}/capture`)
  }

  /** Void an authorized (`requires_capture`) or pending transaction → `canceled`. */
  void(id: string): Promise<Transaction> {
    return this.http.request<Transaction>("POST", `/api/transactions/${id}/void`)
  }

  /** Aggregate stats for dashboards (org-scoped): by status/currency + 30-day series. */
  stats(): Promise<TransactionStats> {
    return this.http.request<TransactionStats>("GET", "/api/transactions/stats")
  }
}

class CustomersResource {
  private readonly http: Http

  constructor(http: Http) {
    this.http = http
  }

  /** Customers derived from transactions, grouped by email (org-scoped). */
  list(): Promise<CustomerSummary[]> {
    return this.http.request<CustomerSummary[]>("GET", "/api/customers")
  }
}

class WebhooksResource {
  private readonly http: Http

  constructor(http: Http) {
    this.http = http
  }

  list(orgId: string): Promise<WebhookEndpoint[]> {
    return this.http.request<WebhookEndpoint[]>(
      "GET",
      `/api/webhooks?orgId=${encodeURIComponent(orgId)}`,
    )
  }

  /** Create an endpoint — the signing `secret` is returned exactly once. */
  create(input: CreateWebhookInput): Promise<WebhookEndpoint & { secret: string }> {
    return this.http.request<WebhookEndpoint & { secret: string }>("POST", "/api/webhooks", input)
  }

  delete(id: string): Promise<{ ok: boolean }> {
    return this.http.request<{ ok: boolean }>("DELETE", `/api/webhooks/${id}`)
  }

  deliveries(orgId: string): Promise<WebhookDelivery[]> {
    return this.http.request<WebhookDelivery[]>(
      "GET",
      `/api/webhooks/deliveries?orgId=${encodeURIComponent(orgId)}`,
    )
  }

  /** Send a synthetic `webhook.test` event to one endpoint (check the deliveries log). */
  test(id: string): Promise<{ ok: boolean }> {
    return this.http.request<{ ok: boolean }>("POST", `/api/webhooks/${id}/test`)
  }

  /** Re-send a stored (failed) delivery to its endpoint. */
  redeliver(deliveryId: string): Promise<{ ok: boolean }> {
    return this.http.request<{ ok: boolean }>(
      "POST",
      `/api/webhooks/deliveries/${deliveryId}/redeliver`,
    )
  }
}

class CheckoutSessionsResource {
  private readonly http: Http
  private readonly checkoutUrl: string

  constructor(http: Http, checkoutUrl: string) {
    this.http = http
    this.checkoutUrl = checkoutUrl.replace(/\/$/, "")
  }

  /**
   * Create a hosted checkout session (Stripe-style: the session contains the
   * payment — the transaction is created with it, not beforehand).
   * Returns the session with `url` — the pay link containing the session id.
   */
  async create(
    input: CreateCheckoutSessionInput,
    opts?: { idempotencyKey?: string },
  ): Promise<CheckoutSession> {
    const session = await this.http.request<Omit<CheckoutSession, "url">>(
      "POST",
      "/api/checkout/sessions",
      input,
      opts?.idempotencyKey ? { "idempotency-key": opts.idempotencyKey } : undefined,
    )
    return { ...session, url: `${this.checkoutUrl}/pay/${session.id}` }
  }

  /** Public checkout payload for a session id (status, amount, …). No auth needed server-side. */
  get(id: string): Promise<CheckoutSessionPublic> {
    return this.http.request<CheckoutSessionPublic>("GET", `/api/checkout/${id}`)
  }
}

class DisputesResource {
  private readonly http: Http

  constructor(http: Http) {
    this.http = http
  }

  list(orgId: string): Promise<Dispute[]> {
    return this.http.request<Dispute[]>("GET", `/api/disputes?orgId=${orgId}`)
  }

  /** Record a dispute against a transaction (normally a PSP webhook callback). */
  create(input: { orgId: string; transactionId: string; reason: string }): Promise<Dispute> {
    return this.http.request<Dispute>("POST", "/api/disputes", input)
  }

  /** Mark a dispute won/lost. */
  update(id: string, status: Dispute["status"]): Promise<Dispute> {
    return this.http.request<Dispute>("PATCH", `/api/disputes/${id}`, { status })
  }
}

class PaymentMethodsResource {
  private readonly http: Http

  constructor(http: Http) {
    this.http = http
  }

  list(orgId: string, email?: string): Promise<PaymentMethodRecord[]> {
    const qs = email
      ? `?orgId=${orgId}&email=${encodeURIComponent(email)}`
      : `?orgId=${orgId}`
    return this.http.request<PaymentMethodRecord[]>("GET", `/api/payment-methods${qs}`)
  }

  /** Save a payment method — derived from a paid transaction or an explicit email. */
  create(input: { orgId: string; customerEmail?: string; transactionId?: string }): Promise<PaymentMethodRecord> {
    return this.http.request<PaymentMethodRecord>("POST", "/api/payment-methods", input)
  }

  delete(id: string): Promise<{ ok: boolean }> {
    return this.http.request<{ ok: boolean }>("DELETE", `/api/payment-methods/${id}`)
  }
}

class BalanceResource {
  private readonly http: Http

  constructor(http: Http) {
    this.http = http
  }

  /** Available (succeeded − refunded − paid payouts) and pending volume per currency. */
  get(orgId: string): Promise<Balance> {
    return this.http.request<Balance>("GET", `/api/balance?orgId=${orgId}`)
  }
}

class PayoutsResource {
  private readonly http: Http

  constructor(http: Http) {
    this.http = http
  }

  list(orgId: string): Promise<Payout[]> {
    return this.http.request<Payout[]>("GET", `/api/payouts?orgId=${orgId}`)
  }

  /** Request a payout of the available balance. Two-person rule: returns a PENDING payout +
   * approval; it settles (`paid`, `po_…` reference) when approved via `approvals.approve`.
   * → 409 when amount exceeds the available balance. */
  create(input: { orgId: string; amount: number; currency?: string }): Promise<PayoutRequest> {
    return this.http.request<PayoutRequest>("POST", "/api/payouts", input)
  }
}

class ApprovalsResource {
  private readonly http: Http

  constructor(http: Http) {
    this.http = http
  }

  /** List approvals of an org (optionally filtered by status). */
  list(orgId: string, status?: Approval["status"]): Promise<Approval[]> {
    const params = new URLSearchParams({ orgId })
    if (status) params.set("status", status)
    return this.http.request<Approval[]>("GET", `/api/approvals?${params}`)
  }

  /** Approve a pending refund/payout request — executes the money movement.
   * Requires a session login with owner/admin role (API keys get 403). */
  approve(id: string): Promise<{ approval: Approval; transaction?: Transaction; payout?: Payout }> {
    return this.http.request("POST", `/api/approvals/${id}/approve`)
  }

  /** Reject a pending request (a pending payout becomes canceled). */
  reject(id: string): Promise<Approval> {
    return this.http.request<Approval>("POST", `/api/approvals/${id}/reject`)
  }
}

export class PgClient {
  readonly transactions: TransactionsResource
  readonly checkout: { sessions: CheckoutSessionsResource }
  readonly webhooks: WebhooksResource
  readonly customers: CustomersResource
  readonly disputes: DisputesResource
  readonly paymentMethods: PaymentMethodsResource
  readonly balance: BalanceResource
  readonly payouts: PayoutsResource
  readonly approvals: ApprovalsResource

  constructor(options: PgClientOptions) {
    if (!options.apiKey) throw new Error("PgClient: apiKey is required")
    const http = new Http(
      options.baseUrl ?? "http://localhost:3001",
      options.apiKey,
      options.fetch ?? fetch,
    )
    this.transactions = new TransactionsResource(http)
    this.checkout = {
      sessions: new CheckoutSessionsResource(
        http,
        options.checkoutUrl ?? "http://localhost:3003",
      ),
    }
    this.webhooks = new WebhooksResource(http)
    this.customers = new CustomersResource(http)
    this.disputes = new DisputesResource(http)
    this.paymentMethods = new PaymentMethodsResource(http)
    this.balance = new BalanceResource(http)
    this.payouts = new PayoutsResource(http)
    this.approvals = new ApprovalsResource(http)
  }
}

export default PgClient
