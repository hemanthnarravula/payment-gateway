"use client"

import {
  Check,
  Copy,
  Plus,
  RotateCw,
  Send,
  Trash2,
  Webhook,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { Fragment, useEffect, useState } from "react"
import { toast } from "sonner"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Checkbox } from "@workspace/ui/components/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import type { WebhookDeliveryInfo, WebhookEndpointInfo } from "@/lib/api"

const EVENT_TYPES = [
  "payment.succeeded",
  "payment.failed",
  "payment.refunded",
  "checkout.session.expired",
  "webhook.test",
  "*",
] as const

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso))
}

const deliveryVariant = {
  success: "default",
  failed: "destructive",
  pending: "secondary",
} as const

export function WebhooksClient({
  orgId,
  initialEndpoints,
  initialDeliveries,
  initialDeliveriesTotal = 0,
  initialError,
}: {
  orgId: string | null
  initialEndpoints: WebhookEndpointInfo[]
  initialDeliveries: WebhookDeliveryInfo[]
  initialDeliveriesTotal?: number
  initialError: string | null
}) {
  const router = useRouter()
  const [endpoints, setEndpoints] = useState(initialEndpoints)
  const [deliveries, setDeliveries] = useState(initialDeliveries)
  const [deliveriesTotal, setDeliveriesTotal] = useState(initialDeliveriesTotal)
  const [dlPage, setDlPage] = useState(0)
  const DL_PAGE_SIZE = 25
  const [error, setError] = useState<string | null>(initialError)
  const [busy, setBusy] = useState(false)

  // create dialog state
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState("")
  const [events, setEvents] = useState<string[]>([
    "payment.succeeded",
    "payment.failed",
  ])
  const [secret, setSecret] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  useEffect(() => {
    setEndpoints(initialEndpoints)
    setDeliveries(initialDeliveries)
    setDeliveriesTotal(initialDeliveriesTotal)
    setError(initialError)
  }, [
    initialEndpoints,
    initialDeliveries,
    initialDeliveriesTotal,
    initialError,
  ])

  async function refresh(page = dlPage) {
    if (!orgId) return
    const [ep, dl] = await Promise.all([
      fetch(`/api/webhooks?orgId=${encodeURIComponent(orgId)}`).then((r) =>
        r.ok ? (r.json() as Promise<{ data: WebhookEndpointInfo[] }>) : null
      ),
      fetch(
        `/api/webhooks/deliveries?orgId=${encodeURIComponent(orgId)}&limit=${DL_PAGE_SIZE}&offset=${page * DL_PAGE_SIZE}`
      ).then((r) =>
        r.ok
          ? (r.json() as Promise<{
              data: WebhookDeliveryInfo[]
              count: number
            }>)
          : null
      ),
    ])
    if (ep) setEndpoints(ep.data)
    if (dl) {
      setDeliveries(dl.data)
      setDeliveriesTotal(dl.count)
    }
  }

  async function createEndpoint(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId, url, events }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? `API responded ${res.status}`)
      setSecret(body.data.secret as string)
      setCopied(false)
      toast.success("Webhook endpoint created")
      setUrl("")
      setEvents(["payment.succeeded", "payment.failed"])
      await refresh()
      router.refresh()
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to create endpoint"
      setError(message)
      toast.error(message)
    } finally {
      setBusy(false)
    }
  }

  async function deleteEndpoint(id: string) {
    setBusy(true)
    try {
      const res = await fetch(`/api/webhooks/${id}`, { method: "DELETE" })
      if (!res.ok) throw new Error(`API responded ${res.status}`)
      toast.success("Endpoint deleted")
      await refresh()
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete")
    } finally {
      setBusy(false)
    }
  }

  async function redeliver(id: string) {
    setBusy(true)
    try {
      const res = await fetch(`/api/webhooks/deliveries/${id}/redeliver`, {
        method: "POST",
      })
      if (!res.ok) throw new Error(`API responded ${res.status}`)
      toast.success("Delivery re-queued")
      setTimeout(() => void refresh(), 1500)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to redeliver")
    } finally {
      setBusy(false)
    }
  }

  async function sendTest(id: string) {
    setBusy(true)
    try {
      const res = await fetch(`/api/webhooks/${id}/test`, { method: "POST" })
      if (!res.ok) throw new Error(`API responded ${res.status}`)
      toast.success("Test event sent — check the deliveries log below")
      setTimeout(() => void refresh(), 1200)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send test")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {error && <p className="text-sm text-destructive">{error}</p>}

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>Endpoints</CardTitle>
            <CardDescription>
              Deliveries are signed with{" "}
              <code className="font-mono text-xs">Stripe-style</code>{" "}
              <code className="font-mono text-xs">t=…,v1=…</code> HMAC headers
              and retried 3×.
            </CardDescription>
          </div>
          <Dialog
            open={open}
            onOpenChange={(o) => {
              setOpen(o)
              if (!o) setSecret(null)
            }}
          >
            <DialogTrigger
              render={
                <Button disabled={!orgId}>
                  <Plus /> Add endpoint
                </Button>
              }
            />
            <DialogContent>
              {secret ? (
                <>
                  <DialogHeader>
                    <DialogTitle>Endpoint created</DialogTitle>
                    <DialogDescription>
                      Copy the signing secret now — it is shown only once.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="flex items-center gap-2 rounded-md border bg-muted/50 p-2">
                    <code className="flex-1 truncate font-mono text-xs">
                      {secret}
                    </code>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Copy secret"
                      onClick={() => {
                        navigator.clipboard.writeText(secret)
                        setCopied(true)
                        toast.success("Secret copied")
                        setTimeout(() => setCopied(false), 1500)
                      }}
                    >
                      {copied ? <Check /> : <Copy />}
                    </Button>
                  </div>
                  <DialogFooter>
                    <Button onClick={() => setOpen(false)}>Done</Button>
                  </DialogFooter>
                </>
              ) : (
                <form onSubmit={createEndpoint}>
                  <DialogHeader>
                    <DialogTitle>Add webhook endpoint</DialogTitle>
                    <DialogDescription>
                      We POST a JSON event with{" "}
                      <code className="font-mono text-xs">x-pg-signature</code>{" "}
                      to this URL.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="flex flex-col gap-4 py-4">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="wh-url">URL</Label>
                      <Input
                        id="wh-url"
                        type="url"
                        required
                        placeholder="https://yourapp.com/webhooks/pg"
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                      />
                    </div>
                    <div className="flex flex-col gap-2">
                      <Label>Events</Label>
                      <div className="grid grid-cols-2 gap-2">
                        {EVENT_TYPES.map((ev) => (
                          <label
                            key={ev}
                            className="flex items-center gap-2 text-sm"
                          >
                            <Checkbox
                              checked={events.includes(ev)}
                              onCheckedChange={(checked) =>
                                setEvents((prev) =>
                                  checked
                                    ? [...prev, ev]
                                    : prev.filter((x) => x !== ev)
                                )
                              }
                            />
                            <code className="font-mono text-xs">{ev}</code>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button
                      type="submit"
                      disabled={busy || events.length === 0}
                    >
                      Create endpoint
                    </Button>
                  </DialogFooter>
                </form>
              )}
            </DialogContent>
          </Dialog>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>URL</TableHead>
                <TableHead>Events</TableHead>
                <TableHead>Active</TableHead>
                <TableHead>Health</TableHead>
                <TableHead>Created</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {endpoints.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="text-center text-muted-foreground"
                  >
                    <Webhook className="mx-auto mb-2 size-5" />
                    No endpoints yet — add one to receive events.
                  </TableCell>
                </TableRow>
              )}
              {endpoints.map((ep) => (
                <TableRow key={ep.id}>
                  <TableCell className="max-w-72 truncate font-mono text-xs">
                    {ep.url}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {ep.events.map((ev) => (
                        <Badge
                          key={ev}
                          variant="outline"
                          className="font-mono text-[10px]"
                        >
                          {ev}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={ep.active ? "default" : "secondary"}>
                      {ep.active ? "active" : "off"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {!ep.active && ep.consecutiveFailures >= 5 ? (
                      <Badge variant="destructive">
                        auto-disabled ({ep.consecutiveFailures} failures)
                      </Badge>
                    ) : ep.lastDeliveryStatus === "failed" ? (
                      <Badge variant="destructive">
                        failing ({ep.consecutiveFailures}/{5})
                      </Badge>
                    ) : ep.lastDeliveryStatus === "success" ? (
                      <Badge variant="outline">healthy</Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        no deliveries
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDate(ep.createdAt)}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => sendTest(ep.id)}
                      >
                        <Send /> Test
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={busy}
                        onClick={() => deleteEndpoint(ep.id)}
                        aria-label={`Delete endpoint ${ep.id}`}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Deliveries</CardTitle>
          <CardDescription>
            Most recent delivery attempts (success, retries, errors)
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Attempts</TableHead>
                <TableHead>Response</TableHead>
                <TableHead>At</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {deliveries.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="text-center text-muted-foreground"
                  >
                    No deliveries yet.
                  </TableCell>
                </TableRow>
              )}
              {deliveries.map((d) => (
                <Fragment key={d.id}>
                  <TableRow>
                    <TableCell className="font-mono text-xs">
                      {d.eventType}
                    </TableCell>
                    <TableCell>
                      <Badge variant={deliveryVariant[d.status]}>
                        {d.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="tabular-nums">{d.attempts}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {d.responseStatus ?? d.lastError ?? "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDate(d.createdAt)}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1">
                        {d.status === "failed" && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => redeliver(d.id)}
                          >
                            <RotateCw /> Redeliver
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setExpandedId(expandedId === d.id ? null : d.id)
                          }
                        >
                          {expandedId === d.id ? "Hide" : "Payload"}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                  {expandedId === d.id && (
                    <TableRow>
                      <TableCell colSpan={6} className="bg-muted/40 p-0">
                        <pre className="max-h-64 overflow-auto p-4 font-mono text-xs">
                          {JSON.stringify(d.payload, null, 2)}
                        </pre>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
          {deliveriesTotal > DL_PAGE_SIZE && (
            <div className="flex items-center justify-between border-t px-4 py-2">
              <span className="text-xs text-muted-foreground">
                Page {dlPage + 1} of{" "}
                {Math.max(1, Math.ceil(deliveriesTotal / DL_PAGE_SIZE))} ·{" "}
                {deliveriesTotal} total
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={dlPage <= 0}
                  onClick={() => {
                    setDlPage(dlPage - 1)
                    void refresh(dlPage - 1)
                  }}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={(dlPage + 1) * DL_PAGE_SIZE >= deliveriesTotal}
                  onClick={() => {
                    setDlPage(dlPage + 1)
                    void refresh(dlPage + 1)
                  }}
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
