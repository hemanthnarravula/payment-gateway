import { PageHeader } from "@/components/page-header"
import { TransactionsClient } from "@/components/transactions-client"
import { getTransactions, type Transaction } from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function TransactionsPage() {
  let transactions: Transaction[] = []
  let error: string | null = null
  try {
    transactions = await getTransactions()
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load transactions"
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Transactions"
        description={`Live from the Hono API — ${transactions.length} record${
          transactions.length === 1 ? "" : "s"
        }`}
      />
      <TransactionsClient
        initialTransactions={transactions}
        initialError={error}
      />
    </div>
  )
}
