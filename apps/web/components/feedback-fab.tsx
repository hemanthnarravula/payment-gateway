"use client"

import { MessageSquarePlus, Send, X } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"

import { Button } from "@workspace/ui/components/button"
import { Label } from "@workspace/ui/components/label"
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@workspace/ui/components/popover"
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

const CATEGORIES: FeedbackCategory[] = ["bug", "idea", "question", "other"]

/**
 * Floating feedback button (bottom-right of every dashboard page) that opens
 * an animated popover with the feedback form, anchored to the button.
 */
export function FeedbackFab({ orgId }: { orgId: string | null }) {
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState<FeedbackCategory>("bug")
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)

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
      toast.success("Feedback sent — thank you!")
      setOpen(false)
      setMessage("")
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to send feedback"
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="icon"
            className="fixed right-6 bottom-20 z-40 size-12 rounded-full shadow-lg"
            title="Send feedback"
            aria-label="Send feedback"
          />
        }
      >
        <MessageSquarePlus className="size-5" />
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-80">
        <Button
          variant="ghost"
          size="icon"
          className="absolute top-2 right-2 size-7"
          onClick={() => setOpen(false)}
          aria-label="Close"
        >
          <X className="size-4" />
        </Button>
        <PopoverHeader>
          <PopoverTitle>Send feedback</PopoverTitle>
          <PopoverDescription>
            Bug, idea or question — it lands in the Feedback inbox for the org
            owners/admins.
          </PopoverDescription>
        </PopoverHeader>
        <form onSubmit={submit} className="flex flex-col gap-3 p-4 pt-2">
          <div className="flex flex-col gap-1.5">
            <Label>Category</Label>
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
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="fabMessage">Message</Label>
            <Textarea
              id="fabMessage"
              required
              minLength={3}
              maxLength={4000}
              rows={4}
              placeholder="What happened? What would you like to see?"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={busy || !orgId} className="w-fit">
            <Send className="size-4" /> {busy ? "Sending…" : "Send feedback"}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}
