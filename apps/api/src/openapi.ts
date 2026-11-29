/**
 * Hand-maintained OpenAPI 3.1 spec for the public API, served at GET /api/openapi.json.
 * Keep in sync with the zod schemas in src/routes/* (AGENTS.md rule).
 */

const bearer = { bearerAuth: [] }
const sessionOrKey = [{ sessionCookie: [] }, { bearerAuth: [] }]

const transactionSchema = {
  type: "object",
  properties: {
    id: { type: "string", format: "uuid" },
    orgId: { type: "string", format: "uuid" },
    amount: { type: "number" },
    currency: { type: "string", example: "USD" },
    status: {
      type: "string",
      enum: ["pending", "processing", "succeeded", "failed", "refunded", "canceled", "expired", "requires_capture"],
    },
    paymentMethod: { type: "string", enum: ["card", "apple_pay", "google_pay", "paypal", "bank_transfer", "crypto"] },
    customerEmail: { type: "string", format: "email" },
    description: { type: "string", nullable: true },
    providerReference: { type: "string", nullable: true },
    metadata: { type: "object", nullable: true },
    createdAt: { type: "string", format: "date-time" },
    updatedAt: { type: "string", format: "date-time" },
  },
  required: ["id", "orgId", "amount", "currency", "status", "paymentMethod", "customerEmail", "createdAt", "updatedAt"],
}

const envelope = (schema: unknown) => ({
  type: "object",
  properties: { data: schema },
})

const jsonBody = (schema: unknown) => ({
  required: true,
  content: { "application/json": { schema } },
})

const error = (description: string) => ({
  description,
  content: { "application/json": { schema: { type: "object", properties: { error: { type: "string" } } } } },
})

export const openApiSpec = {
  openapi: "3.1.0",
  info: {
    title: "Acme Payment Gateway API",
    version: "0.1.0",
    description:
      "Payment gateway API: transactions, hosted checkout sessions, payment links, webhooks, organizations, API keys, PSP connections. Auth: session cookie (dashboard) or `Authorization: Bearer pg_live_…` (SDK).",
  },
  servers: [{ url: "http://localhost:3001" }],
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", description: "`pg_live_…` API key" },
      sessionCookie: { type: "apiKey", in: "cookie", name: "session" },
    },
    schemas: {
      Transaction: transactionSchema,
      IdempotencyKey: {
        type: "string",
        description: "Send as `Idempotency-Key` header on mutating requests; duplicates replay the first response with `Idempotent-Replayed: true` (24 h).",
      },
    },
  },
  paths: {
    "/health": {
      get: { summary: "Health check", responses: { "200": { description: "ok" } } },
    },
    "/api/auth/login": {
      post: {
        summary: "Email + password login (sets `session` cookie)",
        requestBody: jsonBody({
          type: "object",
          required: ["email", "password"],
          properties: { email: { type: "string", format: "email" }, password: { type: "string" } },
        }),
        responses: { "200": { description: "Logged in" }, "401": error("Invalid credentials") },
      },
    },
    "/api/auth/me": {
      get: {
        summary: "Current user",
        security: [{ sessionCookie: [] }],
        responses: { "200": { description: "User" }, "401": error("Unauthorized") },
      },
    },
    "/api/auth/sessions": {
      get: {
        summary: "Active sessions of the current user",
        security: [{ sessionCookie: [] }],
        responses: { "200": { description: "Sessions (`current` flags this device)" } },
      },
    },
    "/api/auth/password/change": {
      post: {
        summary: "Change password",
        security: [{ sessionCookie: [] }],
        requestBody: jsonBody({
          type: "object",
          required: ["currentPassword", "newPassword"],
          properties: { currentPassword: { type: "string" }, newPassword: { type: "string", minLength: 8 } },
        }),
        responses: { "200": { description: "Updated" }, "401": error("Wrong current password") },
      },
    },
    "/api/transactions": {
      get: {
        summary: "List transactions (org-scoped; supports status/currency/q/limit/offset and format=csv)",
        security: sessionOrKey,
        parameters: [
          { name: "status", in: "query", schema: { type: "string" } },
          { name: "currency", in: "query", schema: { type: "string" } },
          { name: "q", in: "query", schema: { type: "string" }, description: "Search email/description" },
          { name: "limit", in: "query", schema: { type: "integer", default: 20 } },
          { name: "offset", in: "query", schema: { type: "integer", default: 0 } },
          { name: "format", in: "query", schema: { type: "string", enum: ["json", "csv"], default: "json" } },
        ],
        responses: { "200": { description: "Transactions + count" } },
      },
      post: {
        summary: "Create a transaction",
        security: sessionOrKey,
        parameters: [{ name: "Idempotency-Key", in: "header", schema: { type: "string" } }],
        requestBody: jsonBody({
          type: "object",
          required: ["amount", "customerEmail", "paymentMethod"],
          properties: {
            amount: { type: "number" },
            currency: { type: "string", default: "USD" },
            customerEmail: { type: "string", format: "email" },
            paymentMethod: { type: "string", enum: ["card", "paypal", "bank_transfer", "crypto"] },
            description: { type: "string" },
            status: { type: "string", default: "pending" },
            metadata: { type: "object" },
            orgId: { type: "string", format: "uuid", description: "Session users may pick any org they belong to" },
          },
        }),
        responses: { "201": { description: "Created", content: { "application/json": { schema: envelope({ $ref: "#/components/schemas/Transaction" }) } } }, "403": error("Not a member of that org") },
      },
    },
    "/api/transactions/stats": {
      get: {
        summary: "Dashboard aggregates: byStatus + 30-day series",
        security: sessionOrKey,
        responses: { "200": { description: "Stats" } },
      },
    },
    "/api/transactions/{id}": {
      get: {
        summary: "Get one transaction",
        security: sessionOrKey,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Transaction" }, "404": error("Not found") },
      },
      patch: {
        summary: "Update a transaction",
        security: sessionOrKey,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Updated" } },
      },
      delete: {
        summary: "Delete a transaction",
        security: sessionOrKey,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Deleted" }, "404": error("Not found") },
      },
    },
    "/api/transactions/{id}/refund": {
      post: {
        summary: "Request a refund of a succeeded transaction — two-person rule: returns 202 with a pending approval; the refund executes on POST /api/approvals/{id}/approve (409 at request time if not succeeded / amount too high)",
        security: sessionOrKey,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "202": { description: "Approval created (pending)" }, "409": error("Not succeeded / amount too high") },
      },
    },
    "/api/transactions/{id}/capture": {
      post: {
        summary: "Capture an authorized (requires_capture) transaction → succeeded (PSP capture when a real reference exists)",
        security: sessionOrKey,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Captured" }, "409": error("Not awaiting capture") },
      },
    },
    "/api/transactions/{id}/void": {
      post: {
        summary: "Void an authorized (requires_capture) or pending transaction → canceled",
        security: sessionOrKey,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Voided" }, "409": error("Cannot void this status") },
      },
    },
    "/api/disputes": {
      get: {
        summary: "List disputes (chargebacks) of an org",
        security: sessionOrKey,
        parameters: [{ name: "orgId", in: "query", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Disputes" }, "403": error("Forbidden") },
      },
      post: {
        summary: "Record a dispute against a transaction (normally a PSP webhook callback); fires charge.dispute.created",
        security: sessionOrKey,
        responses: { "201": { description: "Created" }, "404": error("Transaction not found") },
      },
    },
    "/api/disputes/{id}": {
      patch: {
        summary: "Mark a dispute won/lost",
        security: sessionOrKey,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Updated" }, "404": error("Not found") },
      },
    },
    "/api/payment-methods": {
      get: {
        summary: "Saved payment methods of an org (optional ?email= filter). Never returns the PSP token.",
        security: sessionOrKey,
        parameters: [
          { name: "orgId", in: "query", required: true, schema: { type: "string", format: "uuid" } },
          { name: "email", in: "query", schema: { type: "string", format: "email" } },
        ],
        responses: { "200": { description: "Saved methods" }, "403": error("Forbidden") },
      },
      post: {
        summary: "Save a payment method — from a paid transactionId or an explicit customerEmail",
        security: sessionOrKey,
        responses: { "201": { description: "Saved" }, "404": error("Transaction not found") },
      },
    },
    "/api/payment-methods/{id}": {
      delete: {
        summary: "Delete a saved payment method",
        security: sessionOrKey,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Deleted" }, "404": error("Not found") },
      },
    },
    "/api/balance": {
      get: {
        summary: "Available (succeeded − refunded − paid payouts) and pending volume per currency",
        security: sessionOrKey,
        parameters: [{ name: "orgId", in: "query", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Balance per currency" }, "403": error("Forbidden") },
      },
    },
    "/api/payouts": {
      get: {
        summary: "List payouts of an org",
        security: sessionOrKey,
        parameters: [{ name: "orgId", in: "query", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Payouts" }, "403": error("Forbidden") },
      },
      post: {
        summary: "Request a payout of the available balance — two-person rule: returns 201 with a PENDING payout + pending approval; it settles (paid, po_… reference) on POST /api/approvals/{id}/approve. 409 when amount exceeds balance",
        security: sessionOrKey,
        responses: { "201": { description: "Payout + approval created (pending)" }, "409": error("Insufficient balance") },
      },
    },
    "/api/approvals": {
      get: {
        summary: "List approvals of an org (optional ?status=pending|approved|rejected), with requester/decider emails",
        security: sessionOrKey,
        parameters: [
          { name: "orgId", in: "query", required: true, schema: { type: "string", format: "uuid" } },
          { name: "status", in: "query", schema: { type: "string", enum: ["pending", "approved", "rejected"] } },
        ],
        responses: { "200": { description: "Approvals" }, "403": error("Forbidden") },
      },
    },
    "/api/approvals/{id}/approve": {
      post: {
        summary: "Approve a pending approval → executes the refund (PSP/local) or settles the payout (balance re-checked, po_… reference, fires payout.paid). Session login with owner/admin role required — API keys get 403. 409 if already decided or balance now insufficient",
        security: [{ sessionCookie: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Approved + executed" }, "403": error("Not owner/admin or API key"), "404": error("Not found"), "409": error("Already decided / insufficient balance") },
      },
    },
    "/api/approvals/{id}/reject": {
      post: {
        summary: "Reject a pending approval — nothing moves; a pending payout becomes canceled. Session owner/admin only",
        security: [{ sessionCookie: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Rejected" }, "403": error("Not owner/admin or API key"), "404": error("Not found"), "409": error("Already decided") },
      },
    },
    "/api/checkout/{id}/methods": {
      get: {
        summary: "Saved payment methods for the session's customer email (public — session id is the secret; returns display fields only, never the token; 404 unknown, 410 expired, empty when email doesn't match)",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          { name: "email", in: "query", required: true, schema: { type: "string", format: "email" } },
        ],
        responses: { "200": { description: "Saved methods" }, "404": error("Not found"), "410": error("Expired") },
      },
    },
    "/api/customers": {
      get: {
        summary: "Customers derived from transactions (grouped by email)",
        security: sessionOrKey,
        responses: { "200": { description: "Customers" } },
      },
    },
    "/api/checkout/sessions": {
      get: {
        summary: "List checkout sessions (status/q/limit/offset filters)",
        security: sessionOrKey,
        parameters: [
          { name: "status", in: "query", schema: { type: "string" } },
          { name: "q", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", default: 20 } },
          { name: "offset", in: "query", schema: { type: "integer", default: 0 } },
        ],
        responses: { "200": { description: "Sessions with `url` (pay link)" } },
      },
      post: {
        summary: "Create a hosted checkout session (Stripe-style: creates the transaction too)",
        security: sessionOrKey,
        parameters: [{ name: "Idempotency-Key", in: "header", schema: { type: "string" } }],
        requestBody: jsonBody({
          type: "object",
          required: ["amount", "customerEmail"],
          properties: {
            amount: { type: "number" },
            currency: { type: "string", default: "USD" },
            customerEmail: { type: "string", format: "email" },
            description: { type: "string" },
            paymentMethod: { type: "string", default: "card" },
            metadata: { type: "object" },
            successUrl: { type: "string", format: "uri", description: "Browser redirected here after payment (?session_id= appended)" },
            cancelUrl: { type: "string", format: "uri" },
            orgId: { type: "string", format: "uuid" },
          },
        }),
        responses: { "201": { description: "Session with `id` and `url` = `<checkoutUrl>/pay/<id>`" } },
      },
    },
    "/api/checkout/sessions/{id}/cancel": {
      post: {
        summary: "Cancel a pending checkout session",
        security: sessionOrKey,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Canceled" }, "404": error("Not found"), "409": error("Not pending") },
      },
    },
    "/api/checkout/{id}": {
      get: {
        summary: "Public checkout payload (session id is the secret). 410 when expired.",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Public transaction fields" }, "404": error("Unknown"), "410": error("Expired") },
      },
    },
    "/api/checkout/{id}/pay": {
      post: {
        summary: "Pay a checkout session with a card (Luhn + expiry checked; test cards 4242…/4000…0002). Rate-limited: 429 after 10 attempts / 10 min / session / IP.",
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "string" } },
          { name: "Idempotency-Key", in: "header", schema: { type: "string" } },
        ],
        requestBody: jsonBody({
          oneOf: [
            {
              type: "object",
              required: ["card"],
              properties: {
                card: {
                  type: "object",
                  required: ["name", "number", "expMonth", "expYear", "cvc"],
                  properties: {
                    name: { type: "string" },
                    number: { type: "string", example: "4242424242424242" },
                    expMonth: { type: "integer" },
                    expYear: { type: "integer" },
                    cvc: { type: "string" },
                  },
                },
              },
            },
            { type: "object", required: ["transientToken"], properties: { transientToken: { type: "string", description: "Cybersource Flex Microform transient token" } } },
          ],
        }),
        responses: {
          "200": { description: "Succeeded — includes `redirectUrl` when successUrl was set" },
          "402": error("Bad card / declined"),
          "409": error("Already succeeded/refunded or not card"),
          "410": error("Session expired"),
          "429": error("Too many attempts — see Retry-After"),
        },
      },
    },
    "/api/webhooks": {
      get: {
        summary: "List webhook endpoints of an org (secret never returned)",
        security: sessionOrKey,
        parameters: [{ name: "orgId", in: "query", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Endpoints" } },
      },
      post: {
        summary: "Create an endpoint — signing `secret` returned once. orgId optional (defaults to caller's org).",
        security: sessionOrKey,
        requestBody: jsonBody({
          type: "object",
          required: ["url", "events"],
          properties: {
            orgId: { type: "string", format: "uuid" },
            url: { type: "string", format: "uri" },
            events: { type: "array", items: { type: "string", enum: ["payment.succeeded", "payment.failed", "payment.refunded", "payment.authorized", "charge.dispute.created", "payout.paid", "checkout.session.expired", "webhook.test", "*"] } },
            active: { type: "boolean", default: true },
          },
        }),
        responses: { "201": { description: "Endpoint + secret" }, "403": error("Forbidden") },
      },
    },
    "/api/webhooks/deliveries": {
      get: {
        summary: "Recent deliveries of an org (status, attempts, response, payload)",
        security: sessionOrKey,
        parameters: [{ name: "orgId", in: "query", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Deliveries" } },
      },
    },
    "/api/webhooks/deliveries/{id}/redeliver": {
      post: {
        summary: "Re-send a stored delivery to its endpoint",
        security: sessionOrKey,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Queued" }, "404": error("Not found"), "403": error("Forbidden") },
      },
    },
    "/api/webhooks/{id}/test": {
      post: {
        summary: "Send a synthetic `webhook.test` event to one endpoint",
        security: sessionOrKey,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Sent" }, "404": error("Not found"), "403": error("Forbidden") },
      },
    },
    "/api/webhooks/{id}": {
      delete: {
        summary: "Delete an endpoint",
        security: sessionOrKey,
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Deleted" } },
      },
    },
    "/api/organizations": {
      get: {
        summary: "Orgs of the current user (with role)",
        security: [{ sessionCookie: [] }],
        responses: { "200": { description: "Orgs" } },
      },
      post: {
        summary: "Create an organization (creator becomes owner)",
        security: [{ sessionCookie: [] }],
        responses: { "201": { description: "Created" } },
      },
    },
    "/api/keys": {
      get: {
        summary: "API keys of an org (raw key never returned)",
        security: [{ sessionCookie: [] }],
        parameters: [{ name: "orgId", in: "query", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Keys" } },
      },
      post: {
        summary: "Create an API key (`pg_live_…` raw key returned once)",
        security: [{ sessionCookie: [] }],
        responses: { "201": { description: "Key + rawKey" } },
      },
    },
    "/api/psp-connections": {
      get: {
        summary: "PSP connections of an org (credentials encrypted, never returned)",
        security: [{ sessionCookie: [] }],
        parameters: [{ name: "orgId", in: "query", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Connections" } },
      },
      post: { summary: "Store encrypted PSP credentials (Cybersource/Adyen)", security: [{ sessionCookie: [] }], responses: { "201": { description: "Created" } } },
    },
    "/api/audit-logs": {
      get: {
        summary: "Audit log of an org (who did what: logins, charges, refunds, key/webhook/member changes)",
        security: sessionOrKey,
        parameters: [
          { name: "orgId", in: "query", required: true, schema: { type: "string", format: "uuid" } },
          { name: "action", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", default: 50 } },
        ],
        responses: { "200": { description: "Audit entries" }, "403": error("Forbidden") },
      },
    },
    "/api/feedback": {
      get: {
        summary: "List an org's dashboard feedback — session login with owner/admin role required (403 otherwise)",
        security: [{ sessionCookie: [] }],
        parameters: [{ name: "orgId", in: "query", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "Feedback entries" }, "403": error("Forbidden") },
      },
      post: {
        summary: "Submit feedback from the dashboard Help page (any member). Body: { orgId?, category: bug|idea|question|other, message }; orgId defaults to the active-org cookie",
        security: [{ sessionCookie: [] }],
        responses: { "201": { description: "Recorded" }, "403": error("Not a member of that org") },
      },
    },
    "/api/openapi.json": {
      get: { summary: "This OpenAPI spec", responses: { "200": { description: "OpenAPI 3.1 JSON" } } },
    },
  },
} as const

export type OpenApiSpec = typeof openApiSpec
