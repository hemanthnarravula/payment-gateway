"use client"

import { Landmark, Wallet } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"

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
import { formatAmount, formatDate } from "@workspace/ui/lib/format"

import type { Balance, Payout } from "@/lib/api"

const PAYOUT_VARIANT: Record<
  Payout["status"],
  "default" | "secondary" | "destructive" | "outline"
> = {
  paid: "default",
  pending: "secondary",
  failed: "destructive",
  canceled: "outline",
}

export function PayoutsClient({
  orgId,
  initialBalance,
  initialPayouts,
  initialError,
}: {
  orgId: string | null
  initialBalance: Balance | null
  initialPayouts: Payout[]
  initialError: string | null
}) {
  const [balance, setBalance] = useState(initialBalance)
  const [payouts, setPayouts] = useState(initialPayouts)
  const [error, setError] = useState<string | null>(initialError)
  const [amount, setAmount] = useState("")
  const [currency, setCurrency] = useState("USD")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setBalance(initialBalance)
    setPayouts(initialPayouts)
    setError(initialError)
  }, [initialBalance, initialPayouts, initialError])

  const currencies = balance ? Object.keys(balance.currencies).sort() : ["USD"]
  const selected = balance?.currencies[currency]

  async function createPayout(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!orgId) return
    setBusy(true)
    try {
      const res = await fetch("/api/payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId, amount: Number(amount), currency }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? `Failed (${res.status})`)
      // 201 with a PENDING payout + pending approval — balance moves only on approval
      const { payout } = body.data as {
        payout: Payout
        approval: { id: string }
      }
      setPayouts((prev) => [payout, ...prev])
      setAmount("")
      toast.success("Payout requested — pending approval on the Approvals page")
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to create payout"
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {balance &&
          Object.entries(balance.currencies)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([cur, v]) => (
              <Card key={cur}>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                    <Wallet className="size-4" /> {cur} balance
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-1">
                  <span className="text-2xl font-semibold tabular-nums">
                    {formatAmount(v.available, cur)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    available · {formatAmount(v.pending, cur)} pending
                  </span>
                </CardContent>
              </Card>
            ))}
        {balance && Object.keys(balance.currencies).length === 0 && (
          <Card>
            <CardContent className="px-4 py-8 text-sm text-muted-foreground">
              No balance yet — succeeded payments will show up here.
            </CardContent>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Landmark className="size-4" /> Request payout
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={createPayout}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="flex w-40 flex-col gap-1.5">
              <Label htmlFor="payoutAmount">Amount</Label>
              <Input
                id="payoutAmount"
                required
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="flex w-32 flex-col gap-1.5">
              <Label>Currency</Label>
              <Select
                value={currency}
                onValueChange={(v) => v && setCurrency(v)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {currencies.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="submit" disabled={busy || !orgId}>
              {busy ? "Processing…" : "Payout"}
            </Button>
            {selected && (
              <span className="text-xs text-muted-foreground">
                Available: {formatAmount(selected.available, currency)}
              </span>
            )}
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {error && (
            <p className="px-4 py-2 text-sm text-destructive">{error}</p>
          )}
          {payouts.length === 0 && !error ? (
            <p className="px-4 py-8 text-sm text-muted-foreground">
              No payouts yet.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Reference</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Paid</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payouts.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium tabular-nums">
                      {formatAmount(p.amount, p.currency)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={PAYOUT_VARIANT[p.status]}>
                        {p.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {p.providerReference ?? "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDate(p.createdAt)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {p.paidAt ? formatDate(p.paidAt) : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
