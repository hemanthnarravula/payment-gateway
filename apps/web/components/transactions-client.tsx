"use client"

import { Copy, CreditCard, Download, Plus, Search, Trash2 } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import {
  formatAmount,
  formatDate,
  statusVariant,
} from "@workspace/ui/lib/format"

import type { PaymentMethod, Transaction, TransactionStatus } from "@/lib/api"
import { apiFetch } from "@/lib/client"

const STATUSES: TransactionStatus[] = [
  "pending",
  "processing",
  "succeeded",
  "failed",
  "refunded",
  "canceled",
  "expired",
]

const paymentMethods: PaymentMethod[] = [
  "card",
  "paypal",
  "bank_transfer",
  "crypto",
]

function filtersToParams({
  page,
  pageSize,
  q,
  status,
  currency,
}: {
  page: number
  pageSize: number
  q: string
  status: string
  currency: string
}) {
  const params = new URLSearchParams()
  if (page > 1) params.set("page", String(page))
  if (q) params.set("q", q)
  if (status) params.set("status", status)
  if (currency) params.set("currency", currency)
  params.set("limit", String(pageSize))
  params.set("offset", String((page - 1) * pageSize))
  return params
}

export function TransactionsClient({
  orgId,
  initialTransactions,
  initialError,
  total: initialTotal = 0,
  page = 1,
  pageSize = 10,
  q = "",
  status = "",
  currency = "",
}: {
  orgId: string | null
  initialTransactions: Transaction[]
  initialError: string | null
  total?: number
  page?: number
  pageSize?: number
  q?: string
  status?: string
  currency?: string
}) {
  const router = useRouter()
  const [transactions, setTransactions] = useState(initialTransactions)
  const [total, setTotal] = useState(initialTotal)
  const [error, setError] = useState<string | null>(initialError)
  const [loading, setLoading] = useState(false)
  const [qInput, setQInput] = useState(q)

  // Re-sync when the server re-renders with new props (e.g. org switch via router.refresh())
  useEffect(() => {
    setTransactions(initialTransactions)
    setTotal(initialTotal)
    setError(initialError)
    setQInput(q)
  }, [initialTransactions, initialTotal, initialError, q])
  const [busy, setBusy] = useState(false)

  // detail sheet
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<Transaction | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [refundAmount, setRefundAmount] = useState("")
  const [confirmDelete, setConfirmDelete] = useState(false)

  // form state
  const [amount, setAmount] = useState("")
  const [formCurrency, setFormCurrency] = useState("USD")
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("card")
  const [customerEmail, setCustomerEmail] = useState("")
  const [description, setDescription] = useState("")

  function pushFilters(next: {
    page?: number
    q?: string
    status?: string
    currency?: string
  }) {
    const params = new URLSearchParams()
    const p = next.page ?? 1
    const query = next.q ?? q
    const st = next.status ?? status
    const cur = next.currency ?? currency
    if (p > 1) params.set("page", String(p))
    if (query) params.set("q", query)
    if (st) params.set("status", st)
    if (cur) params.set("currency", cur)
    router.push(`/transactions${params.size ? `?${params}` : ""}`)
  }

  async function refresh() {
    setLoading(true)
    try {
      const params = filtersToParams({ page, pageSize, q, status, currency })
      const res = await fetch(`/api/transactions?${params}`)
      if (res.ok) {
        const body = (await res.json()) as {
          data: Transaction[]
          count: number
        }
        setTransactions(body.data)
        setTotal(body.count)
        setError(null)
      }
    } finally {
      setLoading(false)
    }
  }

  async function openDetail(id: string) {
    setSelectedId(id)
    setDetail(null)
    setDetailLoading(true)
    try {
      const res = await fetch(`/api/transactions/${id}`)
      if (res.ok) {
        const body = (await res.json()) as { data: Transaction }
        setDetail(body.data)
      }
    } finally {
      setDetailLoading(false)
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
          currency: formCurrency,
          paymentMethod,
          customerEmail,
          description: description || undefined,
        }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error?.message ?? `API responded ${res.status}`)
      }
      toast.success("Transaction created")
      setAmount("")
      setDescription("")
      await refresh()
      router.refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to create"
      setError(message)
      toast.error(message)
    } finally {
      setBusy(false)
    }
  }

  async function deleteTransaction(id: string) {
    setBusy(true)
    try {
      const res = await apiFetch(`/api/transactions/${id}`, {
        method: "DELETE",
      })
      if (!res.ok) throw new Error(`API responded ${res.status}`)
      toast.success("Transaction deleted")
      setSelectedId(null)
      await refresh()
      router.refresh()
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to delete"
      setError(message)
      toast.error(message)
    } finally {
      setBusy(false)
    }
  }

  async function refundTransaction(id: string, amount?: string) {
    setBusy(true)
    setError(null)
    try {
      const res = await apiFetch(`/api/transactions/${id}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(amount ? { amount: Number(amount) } : {}),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? `API responded ${res.status}`)
      // 202: refund only opens a pending approval — an owner/admin approves it on /approvals
      toast.success("Refund requested — pending approval on the Approvals page")
      await refresh()
      router.refresh()
      if (selectedId === id) await openDetail(id)
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to request refund"
      setError(message)
      toast.error(message)
    } finally {
      setBusy(false)
    }
  }

  async function captureTransaction(id: string) {
    setBusy(true)
    try {
      const res = await apiFetch(`/api/transactions/${id}/capture`, {
        method: "POST",
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? `API responded ${res.status}`)
      toast.success("Payment captured")
      await refresh()
      router.refresh()
      if (selectedId === id) await openDetail(id)
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to capture"
      toast.error(message)
    } finally {
      setBusy(false)
    }
  }

  async function voidTransaction(id: string) {
    setBusy(true)
    try {
      const res = await apiFetch(`/api/transactions/${id}/void`, {
        method: "POST",
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? `API responded ${res.status}`)
      toast.success("Authorization voided")
      await refresh()
      router.refresh()
      if (selectedId === id) await openDetail(id)
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to void"
      toast.error(message)
    } finally {
      setBusy(false)
    }
  }

  async function savePaymentMethod(id: string) {
    if (!orgId) {
      toast.error("No active organization selected")
      return
    }
    setBusy(true)
    try {
      const res = await apiFetch(`/api/payment-methods`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId, transactionId: id }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? `API responded ${res.status}`)
      toast.success(
        "Card saved — the customer can now pay with it on checkout links"
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save card")
    } finally {
      setBusy(false)
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const pageParams = (p: number) => {
    const params = new URLSearchParams()
    if (p > 1) params.set("page", String(p))
    if (q) params.set("q", q)
    if (status) params.set("status", status)
    if (currency) params.set("currency", currency)
    return params.size ? `?${params}` : ""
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
                value={formCurrency}
                onChange={(e) => setFormCurrency(e.target.value.toUpperCase())}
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
        <p className="text-sm text-destructive">
          {error} — is the API running on :3001? (pnpm dev)
        </p>
      )}

      <Card>
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
            <Search className="size-4 text-muted-foreground" />
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                pushFilters({ page: 1, q: qInput })
              }}
            >
              <Input
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                placeholder="Search customer email or description…"
                className="h-8 w-64"
              />
              <Button type="submit" variant="outline" size="sm">
                Search
              </Button>
            </form>
            <Select
              value={status || "all"}
              onValueChange={(v) =>
                pushFilters({ page: 1, status: !v || v === "all" ? "" : v })
              }
            >
              <SelectTrigger className="h-8 w-36">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                const fd = new FormData(e.currentTarget)
                pushFilters({
                  page: 1,
                  currency: String(fd.get("currency") ?? "").toUpperCase(),
                })
              }}
            >
              <Input
                name="currency"
                defaultValue={currency}
                placeholder="USD"
                maxLength={3}
                className="h-8 w-20 uppercase"
              />
              <Button type="submit" variant="outline" size="sm">
                Filter
              </Button>
            </form>
            {(q || status || currency) && (
              <Button
                variant="ghost"
                size="sm"
                nativeButton={false}
                render={<Link href="/transactions" />}
              >
                Clear
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="ml-auto"
              nativeButton={false}
              render={
                <a
                  href={`/api/transactions?format=csv&limit=100${q ? `&q=${encodeURIComponent(q)}` : ""}${status ? `&status=${status}` : ""}${currency ? `&currency=${currency}` : ""}`}
                  download
                />
              }
            >
              <Download /> Export CSV
            </Button>
          </div>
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
              {loading &&
                transactions.length === 0 &&
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 7 }).map((_, j) => (
                      <TableCell key={j}>
                        <Skeleton className="h-4 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              {!loading && transactions.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="text-center text-muted-foreground"
                  >
                    No transactions yet.
                  </TableCell>
                </TableRow>
              )}
              {transactions.map((t) => (
                <TableRow
                  key={t.id}
                  className="cursor-pointer"
                  onClick={() => void openDetail(t.id)}
                >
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
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDate(t.createdAt)}
                  </TableCell>
                  <TableCell
                    className="text-right whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-end gap-1">
                      {t.status === "succeeded" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => refundTransaction(t.id)}
                        >
                          Refund
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={busy}
                        onClick={() => deleteTransaction(t.id)}
                        aria-label={`Delete transaction ${t.id}`}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {total > pageSize && (
            <div className="flex items-center justify-between border-t px-4 py-2">
              <span className="text-xs text-muted-foreground">
                Page {page} of {pageCount} · {total} total
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  nativeButton={false}
                  render={
                    <Link href={`/transactions${pageParams(page - 1)}`} />
                  }
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pageCount}
                  nativeButton={false}
                  render={
                    <Link href={`/transactions${pageParams(page + 1)}`} />
                  }
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Sheet
        open={selectedId !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null)
        }}
      >
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Transaction detail</SheetTitle>
            <SheetDescription>
              {selectedId ? (
                <code className="font-mono text-xs break-all">
                  {selectedId}
                </code>
              ) : null}
            </SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-4 px-4">
            {detailLoading && (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-full" />
              </div>
            )}
            {detail && (
              <>
                <div className="flex items-center gap-2">
                  <Badge variant={statusVariant[detail.status]}>
                    {detail.status}
                  </Badge>
                  <span className="text-lg font-semibold tabular-nums">
                    {formatAmount(detail.amount, detail.currency)}
                  </span>
                </div>
                <dl className="flex flex-col gap-2 text-sm">
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Customer</dt>
                    <dd className="font-medium">{detail.customerEmail}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Method</dt>
                    <dd>{detail.paymentMethod}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Description</dt>
                    <dd>{detail.description ?? "—"}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Provider ref</dt>
                    <dd className="font-mono text-xs">
                      {detail.providerReference ?? "—"}
                    </dd>
                  </div>
                  {(() => {
                    const card = (
                      detail.metadata as Record<string, unknown> | null
                    )?.card as { brand?: string; last4?: string } | undefined
                    return card ? (
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">Card</dt>
                        <dd>
                          {card.brand ?? "card"} •••• {card.last4 ?? "????"}
                        </dd>
                      </div>
                    ) : null
                  })()}
                  {(() => {
                    const billing = (
                      detail.metadata as Record<string, unknown> | null
                    )?.billing as
                      | {
                          line1?: string
                          city?: string
                          state?: string
                          postalCode?: string
                          country?: string
                        }
                      | undefined
                    return billing ? (
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">
                          Billing address
                        </dt>
                        <dd className="text-right text-sm">
                          {billing.line1}
                          {billing.city ? `, ${billing.city}` : ""}
                          {billing.state ? `, ${billing.state}` : ""}{" "}
                          {billing.postalCode} {billing.country}
                        </dd>
                      </div>
                    ) : null
                  })()}
                  {(() => {
                    const refunded = (
                      detail.metadata as Record<string, unknown> | null
                    )?.refundedAmount
                    return typeof refunded === "number" && refunded > 0 ? (
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">Refunded</dt>
                        <dd className="tabular-nums">
                          {formatAmount(refunded, detail.currency)} /{" "}
                          {formatAmount(detail.amount, detail.currency)}
                        </dd>
                      </div>
                    ) : null
                  })()}
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Created</dt>
                    <dd>{formatDate(detail.createdAt)}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Updated</dt>
                    <dd>{formatDate(detail.updatedAt)}</dd>
                  </div>
                </dl>
                {detail.metadata && Object.keys(detail.metadata).length > 0 && (
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">
                      Metadata
                    </span>
                    <pre className="max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs">
                      {JSON.stringify(detail.metadata, null, 2)}
                    </pre>
                  </div>
                )}
                <div className="flex gap-2 pt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      navigator.clipboard.writeText(detail.id)
                      toast.success("Transaction id copied")
                    }}
                  >
                    <Copy /> Copy id
                  </Button>
                  {detail.status === "requires_capture" && (
                    <>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => captureTransaction(detail.id)}
                      >
                        Capture
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => voidTransaction(detail.id)}
                      >
                        Void
                      </Button>
                    </>
                  )}
                  {(detail.status === "succeeded" ||
                    detail.status === "requires_capture") &&
                    (detail.metadata as { card?: { last4?: string } } | null)
                      ?.card && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => savePaymentMethod(detail.id)}
                      >
                        <CreditCard /> Save card
                      </Button>
                    )}
                  {detail.status === "succeeded" && (
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        step="0.01"
                        min="0.01"
                        placeholder={`max ${detail.amount}`}
                        value={refundAmount}
                        onChange={(e) => setRefundAmount(e.target.value)}
                        className="h-8 w-28"
                        title="Leave empty for a full refund"
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          refundTransaction(detail.id, refundAmount)
                        }
                      >
                        Refund
                      </Button>
                    </div>
                  )}
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={busy}
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 /> Delete
                  </Button>
                </div>
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this transaction?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes the transaction (and cascades its
              checkout sessions, approvals and disputes). It does not refund the
              customer — request a refund first if the payment succeeded. This
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={() => {
                setConfirmDelete(false)
                if (detail) void deleteTransaction(detail.id)
              }}
            >
              Yes, delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
