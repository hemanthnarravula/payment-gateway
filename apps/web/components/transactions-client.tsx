"use client"

import { Plus, Trash2 } from "lucide-react"
import { useRouter } from "next/navigation"
import { useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import type { PaymentMethod, Transaction, TransactionStatus } from "@/lib/api"

const statusVariant: Record<
  TransactionStatus,
  "default" | "secondary" | "destructive" | "outline"
> = {
  succeeded: "default",
  pending: "secondary",
  processing: "secondary",
  failed: "destructive",
  refunded: "outline",
  canceled: "outline",
}

const paymentMethods: PaymentMethod[] = [
  "card",
  "paypal",
  "bank_transfer",
  "crypto",
]

function formatAmount(amount: number, currency: string) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
  }).format(amount)
}

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso))
}

export function TransactionsClient({
  initialTransactions,
  initialError,
}: {
  initialTransactions: Transaction[]
  initialError: string | null
}) {
  const router = useRouter()
  const [transactions, setTransactions] = useState(initialTransactions)
  const [error, setError] = useState<string | null>(initialError)
  const [busy, setBusy] = useState(false)

  // form state
  const [amount, setAmount] = useState("")
  const [currency, setCurrency] = useState("USD")
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("card")
  const [customerEmail, setCustomerEmail] = useState("")
  const [description, setDescription] = useState("")

  async function refresh() {
    const res = await fetch("/api/transactions")
    if (res.ok) {
      const body = (await res.json()) as { data: Transaction[] }
      setTransactions(body.data)
      setError(null)
    }
  }

  async function createTransaction(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: Number(amount),
          currency,
          paymentMethod,
          customerEmail,
          description: description || undefined,
        }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error?.message ?? `API responded ${res.status}`)
      }
      setAmount("")
      setDescription("")
      await refresh()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create")
    } finally {
      setBusy(false)
    }
  }

  async function deleteTransaction(id: string) {
    setBusy(true)
    try {
      const res = await fetch(`/api/transactions/${id}`, { method: "DELETE" })
      if (!res.ok) throw new Error(`API responded ${res.status}`)
      await refresh()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>New transaction</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={createTransaction}
            className="flex flex-wrap items-end gap-4"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="amount">Amount</Label>
              <Input
                id="amount"
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="99.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-28"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="currency">Currency</Label>
              <Input
                id="currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                maxLength={3}
                className="w-20 uppercase"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Method</Label>
              <Select
                value={paymentMethod}
                onValueChange={(value) =>
                  setPaymentMethod(value as PaymentMethod)
                }
              >
                <SelectTrigger className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {paymentMethods.map((method) => (
                    <SelectItem key={method} value={method}>
                      {method}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="customerEmail">Customer email</Label>
              <Input
                id="customerEmail"
                type="email"
                required
                placeholder="customer@acme.com"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                className="w-52"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="description">Description</Label>
              <Input
                id="description"
                placeholder="optional"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-44"
              />
            </div>
            <Button type="submit" disabled={busy}>
              <Plus /> Charge
            </Button>
          </form>
        </CardContent>
      </Card>

      {error && (
        <p className="text-destructive text-sm">
          {error} — is the API running on :3001? (pnpm dev)
        </p>
      )}

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Method</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {transactions.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="text-muted-foreground text-center"
                  >
                    No transactions yet.
                  </TableCell>
                </TableRow>
              )}
              {transactions.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="font-medium">
                    {t.customerEmail}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {t.description ?? "—"}
                  </TableCell>
                  <TableCell>{t.paymentMethod}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatAmount(t.amount, t.currency)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={statusVariant[t.status]}>{t.status}</Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs">
                    {formatDate(t.createdAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={busy}
                      onClick={() => deleteTransaction(t.id)}
                      aria-label={`Delete transaction ${t.id}`}
                    >
                      <Trash2 />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
