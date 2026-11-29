"use client"

import { BookOpen, ChevronDown, MessageSquare, Send } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { toast } from "sonner"

import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@workspace/ui/components/collapsible"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Textarea } from "@workspace/ui/components/textarea"

import type { FeedbackCategory } from "@/lib/api"
import { apiFetch } from "@/lib/client"

const DOCS_URL = process.env.NEXT_PUBLIC_DOCS_URL ?? "http://localhost:3004"

const FAQS: { q: string; a: React.ReactNode }[] = [
  {
    q: "How do I create a payment link?",
    a: (
      <>
        Go to{" "}
        <Link href="/links" className="underline">
          Payment links
        </Link>{" "}
        and fill in amount, currency, customer email and method (card, Apple
        Pay, Google Pay). You can also set manual capture (authorize now,
        capture later from the transaction). Or use the SDK:{" "}
        <code>{"pg.checkout.sessions.create({ amount, customerEmail })"}</code>{" "}
        → <code>session.url</code>.
      </>
    ),
  },
  {
    q: "Why is my payment not showing in Transactions?",
    a: (
      <>
        Transactions are scoped to the active organization (the switcher in the
        sidebar). Switch orgs and the list refreshes. The customer only pays via
        the link — the transaction is created with the checkout session, not
        beforehand.
      </>
    ),
  },
  {
    q: "How do refunds and payouts work?",
    a: (
      <>
        Both follow a two-person rule: requesting creates a pending entry on{" "}
        <Link href="/approvals" className="underline">
          Approvals
        </Link>
        , and an owner/admin approves or rejects it there (with a confirmation
        dialog). Refunds support partial amounts.
      </>
    ),
  },
  {
    q: "Where are my API keys and PSP credentials?",
    a: (
      <>
        Organizations → your org: <b>API keys</b> (raw key shown once) and{" "}
        <b>Payment providers (PSP)</b> for Cybersource/Adyen credentials
        (encrypted at rest, never shown again). Checkout branding (logo/accent
        color) is on the same page.
      </>
    ),
  },
  {
    q: "How do webhooks work?",
    a: (
      <>
        See{" "}
        <Link href="/webhooks" className="underline">
          Webhooks
        </Link>{" "}
        and{" "}
        <Link href={`${DOCS_URL}/docs/webhooks`} className="underline">
          the docs
        </Link>{" "}
        — events are signed (whsec_…), retried with backoff, and you can
        re-deliver failed ones.
      </>
    ),
  },
  {
    q: "Test cards?",
    a: (
      <>
        In test mode: <code>4242 4242 4242 4242</code> succeeds (any future
        expiry, any CVC), <code>4000 0000 0000 0002</code> is declined. Card
        fields on the hosted page use Cybersource Flex Microform when the org
        has a PSP connection — the PAN never touches our servers.
      </>
    ),
  },
]

const CATEGORIES: FeedbackCategory[] = ["bug", "idea", "question", "other"]

export function HelpClient({
  orgId,
  orgName,
}: {
  orgId: string | null
  orgName: string | null
}) {
  const [category, setCategory] = useState<FeedbackCategory>("bug")
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!orgId) {
      toast.error("No active organization selected")
      return
    }
    setBusy(true)
    try {
      const res = await apiFetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orgId, category, message }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? `Failed (${res.status})`)
      setSubmitted(true)
      setMessage("")
      toast.success("Feedback sent — thank you!")
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to send feedback"
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <BookOpen className="size-4" /> Documentation
            </CardTitle>
            <CardDescription>
              Developer docs run on :3004 in dev.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <Link href={`${DOCS_URL}/docs`} className="underline">
              Quickstart
            </Link>
            <Link
              href={`${DOCS_URL}/docs/hosted-checkout`}
              className="underline"
            >
              Hosted checkout
            </Link>
            <Link href={`${DOCS_URL}/docs/api-reference`} className="underline">
              API reference
            </Link>
            <Link href={`${DOCS_URL}/docs/sdks`} className="underline">
              Node SDK
            </Link>
            <Link href={`${DOCS_URL}/docs/security`} className="underline">
              Security
            </Link>
            <Link
              href="http://localhost:3001/api/openapi.json"
              className="underline"
            >
              OpenAPI spec (JSON)
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <MessageSquare className="size-4" /> Send feedback
            </CardTitle>
            <CardDescription>
              Filed under {orgName ?? "the active organization"} — owners/admins
              see it below.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {submitted ? (
              <div className="flex flex-col gap-3">
                <p className="text-sm">
                  Thanks! Your feedback was recorded — owners/admins see it on
                  the{" "}
                  <Link href="/feedback" className="underline">
                    Feedback page
                  </Link>
                  .
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  onClick={() => setSubmitted(false)}
                >
                  Send another
                </Button>
              </div>
            ) : (
              <form onSubmit={submit} className="flex flex-col gap-3">
                <Select
                  value={category}
                  onValueChange={(v) =>
                    setCategory((v ?? "other") as FeedbackCategory)
                  }
                >
                  <SelectTrigger className="w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Textarea
                  required
                  minLength={3}
                  maxLength={4000}
                  rows={5}
                  placeholder="What happened? What would you like to see?"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
                <Button
                  type="submit"
                  disabled={busy || !orgId}
                  className="w-fit"
                >
                  <Send className="size-4" />{" "}
                  {busy ? "Sending…" : "Send feedback"}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Frequently asked</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {FAQS.map((f) => (
            <Collapsible key={f.q}>
              <CollapsibleTrigger className="flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-sm font-medium hover:bg-muted/50">
                {f.q}
                <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
              </CollapsibleTrigger>
              <CollapsibleContent className="px-3 pt-2 pb-1 text-sm text-muted-foreground">
                {f.a}
              </CollapsibleContent>
            </Collapsible>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <MessageSquare className="size-4" /> Feedback inbox
          </CardTitle>
          <CardDescription>
            Owners/admins can read submissions on the{" "}
            <Link href="/feedback" className="underline">
              Feedback page
            </Link>
            .
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  )
}
