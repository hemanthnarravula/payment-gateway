import { and, desc, eq, sql, type SQL } from "drizzle-orm"
import { Hono } from "hono"

import type { AuthContext } from "@workspace/auth"
import { db } from "../db"
import { transactions } from "../db/schema"
import { scopedOrgCondition } from "./transactions"

type Ctx = { Variables: AuthContext }

export type CustomerSummary = {
  email: string
  count: number
  succeededCount: number
  failedCount: number
  refundedCount: number
  /** Succeeded volume per currency, e.g. { USD: 123.45 } */
  succeededVolume: Record<string, number>
  lastAt: string
}

export const customersRoute = new Hono<Ctx>()
  // LIST customers derived from transactions (org-scoped), grouped by customer email
  .get("/", async (c) => {
    const scope = await scopedOrgCondition(c)
    const conditions = [scope].filter(
      (condition): condition is SQL => condition !== undefined,
    )
    const rows = await db
      .select({
        email: transactions.customerEmail,
        count: sql<number>`count(*)::int`,
        succeededCount: sql<number>`count(*) filter (where ${transactions.status} = 'succeeded')::int`,
        failedCount: sql<number>`count(*) filter (where ${transactions.status} = 'failed')::int`,
        refundedCount: sql<number>`count(*) filter (where ${transactions.status} = 'refunded')::int`,
        lastAt: sql<string>`max(${transactions.createdAt})`,
      })
      .from(transactions)
      .where(and(...conditions))
      .groupBy(transactions.customerEmail)
      .orderBy(desc(sql`max(${transactions.createdAt})`))
      .limit(100)
    const volumeRows = await db
      .select({
        email: transactions.customerEmail,
        currency: transactions.currency,
        amount: sql<string>`sum(${transactions.amount})`,
      })
      .from(transactions)
      .where(and(...conditions, eq(transactions.status, "succeeded")))
      .groupBy(transactions.customerEmail, transactions.currency)
    const volumeByEmail = new Map<string, Record<string, number>>()
    for (const row of volumeRows) {
      const map = volumeByEmail.get(row.email) ?? {}
      map[row.currency] = (map[row.currency] ?? 0) + Number(row.amount)
      volumeByEmail.set(row.email, map)
    }
    const data: CustomerSummary[] = rows.map((row) => ({
      email: row.email,
      count: Number(row.count),
      succeededCount: Number(row.succeededCount),
      failedCount: Number(row.failedCount),
      refundedCount: Number(row.refundedCount),
      succeededVolume: volumeByEmail.get(row.email) ?? {},
      lastAt: row.lastAt,
    }))
    return c.json({ data })
  })
