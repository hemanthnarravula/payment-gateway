"use client"

import { ShieldAlert } from "lucide-react"
import Link from "next/link"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent } from "@workspace/ui/components/card"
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

import type { Dispute } from "@/lib/api"

const STATUS_VARIANT: Record<
  Dispute["status"],
  "destructive" | "default" | "outline"
> = {
  open: "destructive",
  won: "default",
  lost: "outline",
}

export function DisputesClient({
  orgId,
  initialDisputes,
  initialError,
}: {
  orgId: string | null
  initialDisputes: Dispute[]
  initialError: string | null
}) {
  const [disputes, setDisputes] = useState(initialDisputes)
  const [error, setError] = useState<string | null>(initialError)
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    setDisputes(initialDisputes)
    setError(initialError)
  }, [initialDisputes, initialError])

  async function setStatus(id: string, status: Dispute["status"]) {
    setBusyId(id)
    try {
      const res = await fetch(`/api/disputes/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? `Failed (${res.status})`)
      setDisputes((prev) =>
        prev.map((d) => (d.id === id ? { ...d, status: body.data.status } : d))
      )
      toast.success(`Dispute marked ${status}`)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to update dispute"
      )
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Card>
      <CardContent className="p-0">
        {error && <p className="px-4 py-2 text-sm text-destructive">{error}</p>}
        {disputes.length === 0 && !error ? (
          <div className="flex flex-col items-center gap-2 px-4 py-12 text-sm text-muted-foreground">
            <ShieldAlert className="size-8" />
            No disputes — chargebacks against your payments will appear here.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Transaction</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Opened</TableHead>
                <TableHead className="w-40">Mark as</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {disputes.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>
                    <Link
                      href={`/transactions?q=${d.transactionId.slice(0, 8)}`}
                      className="font-mono text-xs underline-offset-2 hover:underline"
                    >
                      {d.transactionId.slice(0, 8)}…
                    </Link>
                    {d.providerReference && (
                      <span className="ml-2 font-mono text-xs text-muted-foreground">
                        {d.providerReference}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-64 truncate">
                    {d.reason}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {formatAmount(d.amount, d.currency)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[d.status]}>{d.status}</Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDate(d.createdAt)}
                  </TableCell>
                  <TableCell>
                    <Select
                      value={d.status}
                      onValueChange={(v) =>
                        v && setStatus(d.id, v as Dispute["status"])
                      }
                      disabled={busyId === d.id || !orgId}
                    >
                      <SelectTrigger className="h-8 w-32">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="open">open</SelectItem>
                        <SelectItem value="won">won</SelectItem>
                        <SelectItem value="lost">lost</SelectItem>
                      </SelectContent>
                    </Select>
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
