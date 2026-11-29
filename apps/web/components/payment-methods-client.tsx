"use client"

import { CreditCard, Search, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { Button } from "@workspace/ui/components/button"
import { Card, CardContent } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { formatDate } from "@workspace/ui/lib/format"

import type { SavedPaymentMethod } from "@/lib/api"

export function PaymentMethodsClient({
  orgId,
  initialMethods,
  initialError,
}: {
  orgId: string | null
  initialMethods: SavedPaymentMethod[]
  initialError: string | null
}) {
  const [methods, setMethods] = useState(initialMethods)
  const [error, setError] = useState<string | null>(initialError)
  const [query, setQuery] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    setMethods(initialMethods)
    setError(initialError)
  }, [initialMethods, initialError])

  const filtered = query
    ? methods.filter((m) =>
        m.customerEmail.toLowerCase().includes(query.toLowerCase())
      )
    : methods

  async function remove(id: string) {
    setBusyId(id)
    try {
      const res = await fetch(`/api/payment-methods/${id}`, {
        method: "DELETE",
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error ?? `Failed (${res.status})`)
      }
      setMethods((prev) => prev.filter((m) => m.id !== id))
      toast.success("Payment method deleted")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete")
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Card>
      <CardContent className="p-0">
        <div className="flex items-center gap-2 border-b px-4 py-2">
          <Search className="size-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by customer email…"
            className="h-8 w-64"
          />
        </div>
        {error && <p className="px-4 py-2 text-sm text-destructive">{error}</p>}
        {filtered.length === 0 && !error ? (
          <div className="flex flex-col items-center gap-2 px-4 py-12 text-sm text-muted-foreground">
            <CreditCard className="size-8" />
            No saved payment methods yet — save one from a succeeded
            transaction.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Card</TableHead>
                <TableHead>Saved</TableHead>
                <TableHead className="w-16" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="font-medium">
                    {m.customerEmail}
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <CreditCard className="size-4 text-muted-foreground" />
                      {m.brand ?? "card"} •••• {m.last4 ?? "****"}
                    </span>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDate(m.createdAt)}
                  </TableCell>
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busyId === m.id || !orgId}
                      onClick={() => remove(m.id)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
