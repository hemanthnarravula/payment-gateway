"use client"

import { Search, Users } from "lucide-react"
import Link from "next/link"
import { useEffect, useState } from "react"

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

import type { CustomerSummary } from "@/lib/api"

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso))
}

function formatVolume(volume: Record<string, number>) {
  const entries = Object.entries(volume)
  if (entries.length === 0) return "—"
  return entries
    .map(([cur, amount]) => {
      try {
        return new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: cur,
        }).format(amount)
      } catch {
        return `${amount.toFixed(2)} ${cur}`
      }
    })
    .join(" + ")
}

export function CustomersClient({
  initialCustomers,
  initialError,
}: {
  initialCustomers: CustomerSummary[]
  initialError: string | null
}) {
  const [customers, setCustomers] = useState(initialCustomers)
  const [error, setError] = useState<string | null>(initialError)
  const [query, setQuery] = useState("")

  useEffect(() => {
    setCustomers(initialCustomers)
    setError(initialError)
  }, [initialCustomers, initialError])

  const filtered = query
    ? customers.filter((c) =>
        c.email.toLowerCase().includes(query.toLowerCase())
      )
    : customers

  return (
    <Card>
      <CardContent className="p-0">
        <div className="flex items-center gap-2 border-b px-4 py-2">
          <Search className="size-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by email…"
            className="h-8 w-64"
          />
        </div>
        {error && <p className="px-4 py-2 text-sm text-destructive">{error}</p>}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Customer</TableHead>
              <TableHead className="text-right">Payments</TableHead>
              <TableHead className="text-right">Succeeded</TableHead>
              <TableHead className="text-right">Failed</TableHead>
              <TableHead className="text-right">Refunded</TableHead>
              <TableHead className="text-right">Volume</TableHead>
              <TableHead>Last seen</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={8}
                  className="text-center text-muted-foreground"
                >
                  <Users className="mx-auto mb-2 size-5" />
                  No customers yet.
                </TableCell>
              </TableRow>
            )}
            {filtered.map((c) => (
              <TableRow key={c.email}>
                <TableCell className="font-medium">{c.email}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {c.count}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {c.succeededCount}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {c.failedCount}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {c.refundedCount}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatVolume(c.succeededVolume)}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {formatDate(c.lastAt)}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    nativeButton={false}
                    render={
                      <Link
                        href={`/transactions?q=${encodeURIComponent(c.email)}`}
                      />
                    }
                  >
                    <Search /> Transactions
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}
