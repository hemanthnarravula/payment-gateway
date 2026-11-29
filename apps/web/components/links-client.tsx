"use client"

import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  Plus,
  Search,
  XCircle,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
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

import type {
  CheckoutSessionInfo,
  PaymentMethod,
  TransactionStatus,
} from "@/lib/api"

const STATUSES: TransactionStatus[] = [
  "pending",
  "processing",
  "succeeded",
  "failed",
  "refunded",
  "canceled",
  "expired",
]

const paymentMethods: PaymentMethod[] = ["card", "apple_pay", "google_pay"]

function CopyableUrl({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-center gap-2 rounded-md border bg-muted/50 p-2">
      <code className="flex-1 truncate font-mono text-xs">{url}</code>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Copy link"
        onClick={() => {
          navigator.clipboard.writeText(url)
          setCopied(true)
          toast.success("Link copied")
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  )
}

export function LinksClient({
  initialSessions,
  initialError,
  total: initialTotal = 0,
  page = 1,
  pageSize = 10,
  q = "",
  status = "",
}: {
  initialSessions: CheckoutSessionInfo[]
  initialError: string | null
  total?: number
  page?: number
  pageSize?: number
  q?: string
  status?: string
}) {
  const router = useRouter()
  const [sessions, setSessions] = useState(initialSessions)
  const [total, setTotal] = useState(initialTotal)
  const [error, setError] = useState<string | null>(initialError)
  const [loading, setLoading] = useState(false)
  const [qInput, setQInput] = useState(q)

  // Re-sync when the server re-renders with new props (e.g. org switch via router.refresh())
  useEffect(() => {
    setSessions(initialSessions)
    setTotal(initialTotal)
    setError(initialError)
    setQInput(q)
  }, [initialSessions, initialTotal, initialError, q])
  const [busy, setBusy] = useState(false)
  const [newUrl, setNewUrl] = useState<string | null>(null)

  const [amount, setAmount] = useState("")
  const [currency, setCurrency] = useState("USD")
  const [customerEmail, setCustomerEmail] = useState("")
  const [description, setDescription] = useState("")
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("card")
  const [captureMode, setCaptureMode] = useState<"auto" | "manual">("auto")
  const [successUrl, setSuccessUrl] = useState("")
  const [cancelUrl, setCancelUrl] = useState("")

  function pushFilters(next: { page?: number; q?: string; status?: string }) {
    const params = new URLSearchParams()
    const p = next.page ?? 1
    const query = next.q ?? q
    const st = next.status ?? status
    if (p > 1) params.set("page", String(p))
    if (query) params.set("q", query)
    if (st) params.set("status", st)
    router.push(`/links${params.size ? `?${params}` : ""}`)
  }

  async function refresh() {
    setLoading(true)
    try {
      const params = new URLSearchParams({
        limit: String(pageSize),
        offset: String((page - 1) * pageSize),
      })
      if (q) params.set("q", q)
      if (status) params.set("status", status)
      const res = await fetch(`/api/checkout/sessions?${params}`)
      if (res.ok) {
        const body = (await res.json()) as {
          data: CheckoutSessionInfo[]
          count: number
        }
        setSessions(body.data)
        setTotal(body.count)
        setError(null)
      }
    } finally {
      setLoading(false)
    }
  }

  async function createLink(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    setNewUrl(null)
    try {
      const res = await fetch("/api/checkout/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: Number(amount),
          currency,
          customerEmail,
          description: description || undefined,
          paymentMethod,
          capture: captureMode,
          successUrl: successUrl || undefined,
          cancelUrl: cancelUrl || undefined,
        }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(body?.error ?? `API responded ${res.status}`)
      }
      setNewUrl(body.data.url as string)
      toast.success("Payment link created")
      setAmount("")
      setDescription("")
      setSuccessUrl("")
      setCancelUrl("")
      await refresh()
      router.refresh()
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to create link"
      setError(message)
      toast.error(message)
    } finally {
      setBusy(false)
    }
  }

  async function cancelSession(id: string) {
    setBusy(true)
    try {
      const res = await fetch(`/api/checkout/sessions/${id}/cancel`, {
        method: "POST",
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? `API responded ${res.status}`)
      toast.success("Link canceled")
      await refresh()
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to cancel")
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
    return params.size ? `?${params}` : ""
  }

  return (
    <div className="flex flex-col gap-6">
      {error && <p className="text-sm text-destructive">{error}</p>}

      {newUrl && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Link2 className="size-4" /> New payment link — copy or open it
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <CopyableUrl url={newUrl} />
            <div>
              <Button
                variant="outline"
                size="sm"
                nativeButton={false}
                render={<a href={newUrl} target="_blank" rel="noreferrer" />}
              >
                <ExternalLink /> Open checkout page
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>New payment link</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={createLink}
            className="flex flex-wrap items-end gap-4"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="linkAmount">Amount</Label>
              <Input
                id="linkAmount"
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
              <Label htmlFor="linkCurrency">Currency</Label>
              <Input
                id="linkCurrency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                maxLength={3}
                className="w-20 uppercase"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="linkEmail">Customer email</Label>
              <Input
                id="linkEmail"
                type="email"
                required
                placeholder="customer@acme.com"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                className="w-52"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="linkDesc">Description</Label>
              <Input
                id="linkDesc"
                placeholder="optional"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-44"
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
              <Label>Capture</Label>
              <Select
                value={captureMode}
                onValueChange={(value) =>
                  setCaptureMode(value === "manual" ? "manual" : "auto")
                }
              >
                <SelectTrigger className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">
                    auto (capture on payment)
                  </SelectItem>
                  <SelectItem value="manual">
                    manual (authorize, capture later)
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="successUrl">Success URL (optional)</Label>
              <Input
                id="successUrl"
                type="url"
                placeholder="https://yoursite.com/success"
                value={successUrl}
                onChange={(e) => setSuccessUrl(e.target.value)}
                className="w-56"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cancelUrl">Cancel URL (optional)</Label>
              <Input
                id="cancelUrl"
                type="url"
                placeholder="https://yoursite.com/cancel"
                value={cancelUrl}
                onChange={(e) => setCancelUrl(e.target.value)}
                className="w-56"
              />
            </div>
            <Button type="submit" disabled={busy}>
              <Plus /> Create link
            </Button>
          </form>
        </CardContent>
      </Card>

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
                placeholder="Search email, description, or link id…"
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
            {(q || status) && (
              <Button
                variant="ghost"
                size="sm"
                nativeButton={false}
                render={<Link href="/links" />}
              >
                Clear
              </Button>
            )}
          </div>
          <div className="overflow-x-auto">
            <Table className="table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead>Link</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead className="w-24 text-right">Amount</TableHead>
                  <TableHead className="w-24">Status</TableHead>
                  <TableHead className="w-36">Created</TableHead>
                  <TableHead className="w-24" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading &&
                  sessions.length === 0 &&
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 6 }).map((_, j) => (
                        <TableCell key={j}>
                          <Skeleton className="h-4 w-full" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                {!loading && sessions.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="text-center text-muted-foreground"
                    >
                      No payment links yet.
                    </TableCell>
                  </TableRow>
                )}
                {sessions.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell
                      className="font-mono text-xs break-all whitespace-normal"
                      title={s.url}
                    >
                      {s.id}
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-col break-all">
                        <span>{s.customerEmail}</span>
                        {s.description && (
                          <span className="text-xs text-muted-foreground">
                            {s.description}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatAmount(s.amount, s.currency)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusVariant[s.status]}>
                        {s.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap text-muted-foreground">
                      {formatDate(s.createdAt)}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Copy link"
                          onClick={() => {
                            navigator.clipboard.writeText(s.url)
                            toast.success("Link copied")
                          }}
                        >
                          <Copy />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Open link"
                          nativeButton={false}
                          render={
                            <a href={s.url} target="_blank" rel="noreferrer" />
                          }
                        >
                          <ExternalLink />
                        </Button>
                        {s.status === "pending" && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Cancel link ${s.id}`}
                            disabled={busy}
                            onClick={() => cancelSession(s.id)}
                          >
                            <XCircle />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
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
                  render={<Link href={`/links${pageParams(page - 1)}`} />}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pageCount}
                  nativeButton={false}
                  render={<Link href={`/links${pageParams(page + 1)}`} />}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
