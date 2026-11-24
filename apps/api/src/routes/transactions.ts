import { zValidator } from "@hono/zod-validator"
import { and, desc, eq } from "drizzle-orm"
import { Hono } from "hono"
import { z } from "zod"

import { db } from "../db"
import {
  paymentMethodEnum,
  transactionStatusEnum,
  transactions,
} from "../db/schema"

const idParamSchema = z.object({
  id: z.uuid(),
})

const listQuerySchema = z.object({
  status: z.enum(transactionStatusEnum.enumValues).optional(),
  currency: z
    .string()
    .length(3)
    .transform((value) => value.toUpperCase())
    .optional(),
})

const transactionInsertSchema = z.object({
  amount: z.number().positive().max(999_999_999.99),
  currency: z
    .string()
    .length(3)
    .transform((value) => value.toUpperCase())
    .default("USD"),
  status: z.enum(transactionStatusEnum.enumValues).default("pending"),
  paymentMethod: z.enum(paymentMethodEnum.enumValues),
  customerEmail: z.email(),
  description: z.string().max(2000).optional(),
  providerReference: z.string().max(255).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
})

const transactionUpdateSchema = transactionInsertSchema.partial()

export const transactionsRoute = new Hono()
  // LIST transactions, optionally filtered by ?status=&currency=
  .get("/", zValidator("query", listQuerySchema), async (c) => {
    const { status, currency } = c.req.valid("query")
    const conditions = [
      status ? eq(transactions.status, status) : undefined,
      currency ? eq(transactions.currency, currency) : undefined,
    ].filter((condition) => condition !== undefined)
    const rows = await db
      .select()
      .from(transactions)
      .where(and(...conditions))
      .orderBy(desc(transactions.createdAt))
    return c.json({ data: rows, count: rows.length })
  })
  // GET one transaction
  .get("/:id", zValidator("param", idParamSchema), async (c) => {
    const { id } = c.req.valid("param")
    const [row] = await db
      .select()
      .from(transactions)
      .where(eq(transactions.id, id))
    if (!row) return c.json({ error: "Transaction not found" }, 404)
    return c.json({ data: row })
  })
  // CREATE a transaction (e.g. a payment intent)
  .post("/", zValidator("json", transactionInsertSchema), async (c) => {
    const body = c.req.valid("json")
    const [created] = await db.insert(transactions).values(body).returning()
    return c.json({ data: created }, 201)
  })
  // UPDATE a transaction (e.g. mark succeeded/failed, attach provider ref)
  .patch(
    "/:id",
    zValidator("param", idParamSchema),
    zValidator("json", transactionUpdateSchema),
    async (c) => {
      const { id } = c.req.valid("param")
      const body = c.req.valid("json")
      const [updated] = await db
        .update(transactions)
        .set({ ...body, updatedAt: new Date() })
        .where(eq(transactions.id, id))
        .returning()
      if (!updated) return c.json({ error: "Transaction not found" }, 404)
      return c.json({ data: updated })
    },
  )
  // DELETE a transaction
  .delete("/:id", zValidator("param", idParamSchema), async (c) => {
    const { id } = c.req.valid("param")
    const [deleted] = await db
      .delete(transactions)
      .where(eq(transactions.id, id))
      .returning({ id: transactions.id })
    if (!deleted) return c.json({ error: "Transaction not found" }, 404)
    return c.json({ data: deleted })
  })
