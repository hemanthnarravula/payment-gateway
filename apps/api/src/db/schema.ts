import {
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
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
])

export type TransactionStatus = (typeof transactionStatusEnum.enumValues)[number]

export const paymentMethodEnum = pgEnum("payment_method", [
  "card",
  "paypal",
  "bank_transfer",
  "crypto",
])

export const transactions = pgTable("transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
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
