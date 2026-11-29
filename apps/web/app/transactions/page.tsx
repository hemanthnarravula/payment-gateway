import { cookies } from "next/headers"

import { PageHeader } from "@/components/page-header"
import { TransactionsClient } from "@/components/transactions-client"
import { getTransactionsPage, type Transaction } from "@/lib/api"

export const dynamic = "force-dynamic"

const PAGE_SIZE = 10

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string
    q?: string
    status?: string
    currency?: string
  }>
}) {
  const { page: pageParam, q, status, currency } = await searchParams
  const cookieStore = await cookies()
  const activeOrgId = cookieStore.get("active_org")?.value ?? null
  const page = Math.max(1, Number(pageParam ?? 1) || 1)
  let transactions: Transaction[] = []
  let total = 0
  let error: string | null = null
  try {
    const result = await getTransactionsPage({
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
      q,
      status,
      currency,
    })
    transactions = result.transactions
    total = result.total
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load transactions"
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Transactions"
        description={`Live from the Hono API — ${total} record${total === 1 ? "" : "s"}${q ? ` matching “${q}”` : ""}`}
      />
      <TransactionsClient
        orgId={activeOrgId}
        initialTransactions={transactions}
        initialError={error}
        total={total}
        page={page}
        pageSize={PAGE_SIZE}
        q={q ?? ""}
        status={status ?? ""}
        currency={currency ?? ""}
      />
    </div>
  )
}
