"use client"

import { Check, ClipboardCheck, X } from "lucide-react"
import Link from "next/link"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@workspace/ui/components/alert-dialog"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent } from "@workspace/ui/components/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { formatAmount, formatDate } from "@workspace/ui/lib/format"

import type { Approval } from "@/lib/api"
import { apiFetch } from "@/lib/client"

const STATUS_VARIANT: Record<
  Approval["status"],
  "secondary" | "default" | "destructive"
> = {
  pending: "secondary",
  approved: "default",
  rejected: "destructive",
}

export function ApprovalsClient({
  orgId,
  orgName,
  role,
  canApprove,
  initialApprovals,
  initialError,
}: {
  orgId: string | null
  orgName: string | null
  role: string | null
  canApprove: boolean
  initialApprovals: Approval[]
  initialError: string | null
}) {
  const [approvals, setApprovals] = useState(initialApprovals)
  const [error, setError] = useState<string | null>(initialError)
  const [busyId, setBusyId] = useState<string | null>(null)
  // pending confirmation: { id, action, approval } — nothing executes until confirmed
  const [confirm, setConfirm] = useState<{
    id: string
    action: "approve" | "reject"
    label: string
    amount: string
  } | null>(null)

  useEffect(() => {
    setApprovals(initialApprovals)
    setError(initialError)
  }, [initialApprovals, initialError])

  const pending = approvals.filter((a) => a.status === "pending")
  const decided = approvals.filter((a) => a.status !== "pending")

  function askConfirm(id: string, action: "approve" | "reject") {
    const a = approvals.find((x) => x.id === id)
    setConfirm({
      id,
      action,
      label: a
        ? `${a.kind} of ${formatAmount(a.amount, a.currency)}`
        : "this request",
      amount: a ? formatAmount(a.amount, a.currency) : "",
    })
  }

  async function decide(id: string, action: "approve" | "reject") {
    setConfirm(null)
    setBusyId(id)
    try {
      const res = await fetch(`/api/approvals/${id}/${action}`, {
        method: "POST",
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? `Failed (${res.status})`)
      const updated = body.data as Approval
      setApprovals((prev) =>
        prev.map((a) => (a.id === id ? { ...a, ...updated } : a))
      )
      toast.success(
        action === "approve" ? "Approved — money movement executed" : "Rejected"
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to decide")
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="p-0">
          {error && (
            <p className="px-4 py-2 text-sm text-destructive">{error}</p>
          )}
          {pending.length === 0 && !error ? (
            <div className="flex flex-col items-center gap-2 px-4 py-12 text-sm text-muted-foreground">
              <ClipboardCheck className="size-8" />
              No pending approvals — refund and payout requests will appear
              here.
            </div>
          ) : (
            <>
              {!canApprove && pending.length > 0 && (
                <p className="border-b px-4 py-2 text-xs text-amber-700 dark:text-amber-400">
                  {pending.length} pending request
                  {pending.length === 1 ? "" : "s"} in{" "}
                  {orgName ?? "the active organization"}. Only an owner/admin
                  can approve or reject — your role here is {role ?? "unknown"}.
                </p>
              )}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Request</TableHead>
                    <TableHead>Amount</TableHead>
                    <TableHead>Requested by</TableHead>
                    <TableHead>Requested</TableHead>
                    <TableHead className="w-48">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pending.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell>
                        <Badge variant="outline">{a.kind}</Badge>{" "}
                        {a.kind === "refund" && a.transactionId ? (
                          <Link
                            href={`/transactions?q=${a.transactionId.slice(0, 8)}`}
                            className="font-mono text-xs underline-offset-2 hover:underline"
                          >
                            {a.transactionId.slice(0, 8)}…
                          </Link>
                        ) : (
                          <span className="font-mono text-xs text-muted-foreground">
                            payout {a.payoutId?.slice(0, 8)}…
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="font-medium tabular-nums">
                        {formatAmount(a.amount, a.currency)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {a.requestedByEmail ?? a.requestedVia}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDate(a.createdAt)}
                      </TableCell>
                      <TableCell>
                        {canApprove ? (
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              disabled={busyId === a.id || !orgId}
                              onClick={() => askConfirm(a.id, "approve")}
                            >
                              <Check /> Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId === a.id || !orgId}
                              onClick={() => askConfirm(a.id, "reject")}
                            >
                              <X /> Reject
                            </Button>
                          </div>
                        ) : (
                          <Badge variant={STATUS_VARIANT[a.status]}>
                            {a.status}
                          </Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </CardContent>
      </Card>

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.action === "approve" ? "Approve" : "Reject"}{" "}
              {confirm?.label}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.action === "approve"
                ? "Approving executes the money movement immediately — the refund is sent to the PSP / the payout settles (po_… reference) and a webhook fires. This cannot be undone."
                : "Rejecting cancels the request — nothing moves and a pending payout becomes canceled. The requester can ask again."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busyId !== null}
              onClick={() => confirm && decide(confirm.id, confirm.action)}
            >
              {confirm?.action === "approve" ? "Yes, approve" : "Yes, reject"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {decided.length > 0 && (
        <Card>
          <CardContent className="p-0">
            <div className="border-b px-4 py-2 text-xs font-medium text-muted-foreground">
              Decided
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Request</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Decided by</TableHead>
                  <TableHead>Decided</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {decided.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell>
                      <Badge variant="outline">{a.kind}</Badge>{" "}
                      <span className="font-mono text-xs text-muted-foreground">
                        {(a.transactionId ?? a.payoutId)?.slice(0, 8)}…
                      </span>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatAmount(a.amount, a.currency)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[a.status]}>
                        {a.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {a.decidedByEmail ?? "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {a.decidedAt ? formatDate(a.decidedAt) : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
