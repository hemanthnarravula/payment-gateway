export type TransactionStatus =
  | "pending"
  | "processing"
  | "succeeded"
  | "failed"
  | "refunded"
  | "canceled"

export type PaymentMethod = "card" | "paypal" | "bank_transfer" | "crypto"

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

/** Server-side fetch straight from the Hono API (no proxy/CORS involved). */
export async function getTransactions(): Promise<Transaction[]> {
  const res = await fetch(`${API_URL}/api/transactions`, {
    cache: "no-store",
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch transactions: API responded ${res.status}`)
  }
  const body = (await res.json()) as { data: Transaction[] }
  return body.data
}
