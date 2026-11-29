export * from "@workspace/auth/schema"

import { randomBytes } from "node:crypto"

import { organizations, users } from "@workspace/auth/schema"
import {
  boolean,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core"

export const transactionStatusEnum = pgEnum("transaction_status", [
  "pending",
  "processing",
  "succeeded",
  "failed",
  "refunded",
  "canceled",
  "expired",
  "requires_capture",
])

export type TransactionStatus = (typeof transactionStatusEnum.enumValues)[number]

export const paymentMethodEnum = pgEnum("payment_method", [
  "apple_pay",
  "google_pay",
  "card",
  "paypal",
  "bank_transfer",
  "crypto",
])

export const transactions = pgTable("transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").references(() => organizations.id),
  amount: numeric("amount", { precision: 12, scale: 2, mode: "number" }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  status: transactionStatusEnum("status").notNull().default("pending"),
  paymentMethod: paymentMethodEnum("payment_method").notNull(),
  customerEmail: varchar("customer_email", { length: 255 }).notNull(),
  description: text("description"),
  providerReference: varchar("provider_reference", { length: 255 }),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
})

export type Transaction = typeof transactions.$inferSelect
export type NewTransaction = typeof transactions.$inferInsert

/** Short public id for checkout sessions: `cs_` + 11 chars ≈ 14 chars total (fits in /pay/<id> links). */
export function newCheckoutSessionId(): string {
  return `cs_${randomBytes(8).toString("base64url")}`
}

/**
 * Hosted checkout session: its own id (the secret in the /pay/<id> link),
 * pointing at the transaction it collects. Several sessions can exist per
 * transaction; the session id is what customers see, never the raw tx id.
 */
export const checkoutSessions = pgTable("checkout_sessions", {
  id: text("id").primaryKey().$defaultFn(newCheckoutSessionId),
  transactionId: uuid("transaction_id")
    .notNull()
    .references(() => transactions.id, { onDelete: "cascade" }),
  /** Optional merchant URLs: browser is sent here after a successful payment / on cancel. */
  successUrl: text("success_url"),
  cancelUrl: text("cancel_url"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
})

export type CheckoutSession = typeof checkoutSessions.$inferSelect
export type NewCheckoutSession = typeof checkoutSessions.$inferInsert

export const pspProviderEnum = pgEnum("psp_provider", ["cybersource", "adyen"])
export type PspProvider = (typeof pspProviderEnum.enumValues)[number]

export const pspModeEnum = pgEnum("psp_mode", ["test", "live"])
export type PspMode = (typeof pspModeEnum.enumValues)[number]

/**
 * PSP credentials stored per organization (Cybersource / Adyen REST keys).
 * `credentials` is secret and never returned by the API — only field names.
 */
export const pspConnections = pgTable("psp_connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  provider: pspProviderEnum("provider").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  mode: pspModeEnum("mode").notNull().default("test"),
  credentials: jsonb("credentials").notNull(),
  isDefault: boolean("is_default").notNull().default(false),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
})

export type PspConnection = typeof pspConnections.$inferSelect
export type NewPspConnection = typeof pspConnections.$inferInsert

// ── Webhooks ────────────────────────────────────────────────────────────────

export const webhookEndpoints = pgTable("webhook_endpoints", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  url: varchar("url", { length: 2048 }).notNull(),
  /** Signing secret — stored encrypted (same envelope as PSP creds), shown once at creation. */
  secret: jsonb("secret").notNull(),
  events: jsonb("events").$type<string[]>().notNull().default([]),
  active: boolean("active").notNull().default(true),
  /** Health: consecutive failed deliveries; auto-disabled at AUTO_DISABLE_AFTER. */
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true }),
  lastDeliveryStatus: varchar("last_delivery_status", { length: 16 }),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
})

export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(),
  endpointId: uuid("endpoint_id")
    .notNull()
    .references(() => webhookEndpoints.id, { onDelete: "cascade" }),
  eventId: varchar("event_id", { length: 64 }).notNull(),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  payload: jsonb("payload").notNull(),
  status: varchar("status", { length: 16 }).notNull().default("pending"), // pending|success|failed
  attempts: numeric("attempts", { mode: "number" }).notNull().default(0),
  responseStatus: numeric("response_status", { mode: "number" }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
})

// ── Idempotency keys (Stripe-style) ─────────────────────────────────────────

export const idempotencyKeys = pgTable("idempotency_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  key: varchar("key", { length: 255 }).notNull(),
  /** Stored response body, replayed on duplicate requests. */
  response: jsonb("response").notNull(),
  statusCode: numeric("status_code", { mode: "number" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [uniqueIndex("idempotency_keys_org_key_idx").on(t.orgId, t.key)])

// ── Disputes (chargebacks) ──────────────────────────────────────────────────
export const disputeStatusEnum = pgEnum("dispute_status", ["open", "won", "lost"])

export const disputes = pgTable("disputes", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  transactionId: uuid("transaction_id")
    .notNull()
    .references(() => transactions.id, { onDelete: "cascade" }),
  reason: varchar("reason", { length: 255 }).notNull(),
  status: disputeStatusEnum("status").notNull().default("open"),
  amount: numeric("amount", { precision: 12, scale: 2, mode: "number" }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  providerReference: varchar("provider_reference", { length: 255 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

// ── Saved payment methods (card vault for returning customers) ──────────────
export const paymentMethods = pgTable("payment_methods", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  customerEmail: varchar("customer_email", { length: 255 }).notNull(),
  brand: varchar("brand", { length: 32 }),
  last4: varchar("last4", { length: 4 }),
  /** PSP token (or local test token) — never the PAN. */
  token: text("token").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
})

// ── Payouts (settled balance → bank) ────────────────────────────────────────
export const payoutStatusEnum = pgEnum("payout_status", ["pending", "paid", "failed", "canceled"])

export const payouts = pgTable("payouts", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  amount: numeric("amount", { precision: 12, scale: 2, mode: "number" }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  status: payoutStatusEnum("status").notNull().default("pending"),
  providerReference: varchar("provider_reference", { length: 255 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  paidAt: timestamp("paid_at", { withTimezone: true }),
})

// ── Approvals (two-person rule for refunds & payouts) ───────────────────────
export const approvalKindEnum = pgEnum("approval_kind", ["refund", "payout"])
export const approvalStatusEnum = pgEnum("approval_status", ["pending", "approved", "rejected"])

export const approvals = pgTable("approvals", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  kind: approvalKindEnum("kind").notNull(),
  /** Set for kind="refund". */
  transactionId: uuid("transaction_id").references(() => transactions.id, {
    onDelete: "cascade",
  }),
  /** Set for kind="payout". */
  payoutId: uuid("payout_id").references(() => payouts.id, { onDelete: "cascade" }),
  amount: numeric("amount", { precision: 12, scale: 2, mode: "number" }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  status: approvalStatusEnum("status").notNull().default("pending"),
  requestedBy: uuid("requested_by").references(() => users.id, { onDelete: "set null" }),
  /** "session" | "api_key" */
  requestedVia: varchar("requested_via", { length: 16 }).notNull().default("session"),
  decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

// ── Dashboard feedback (help page) ──────────────────────────────────────────
export const feedbackCategoryEnum = pgEnum("feedback_category", [
  "bug",
  "idea",
  "question",
  "other",
])

export const feedback = pgTable("feedback", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  email: varchar("email", { length: 255 }).notNull(),
  category: feedbackCategoryEnum("category").notNull().default("other"),
  message: text("message").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
})
