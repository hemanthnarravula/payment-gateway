"use client"

import { Inbox, Search } from "lucide-react"
import Link from "next/link"
import { useEffect, useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Card, CardContent } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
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
import { formatDate } from "@workspace/ui/lib/format"

import type { Feedback, FeedbackCategory } from "@/lib/api"

const CATEGORY_VARIANT: Record<
  FeedbackCategory,
  "destructive" | "default" | "secondary" | "outline"
> = {
  bug: "destructive",
  idea: "default",
  question: "secondary",
  other: "outline",
}

export function FeedbackClient({
  orgId,
  orgName,
  canView,
  initialFeedback,
  initialError,
}: {
  orgId: string | null
  orgName: string | null
  canView: boolean
  initialFeedback: Feedback[]
  initialError: string | null
}) {
  const [feedback, setFeedback] = useState(initialFeedback)
  const [error, setError] = useState<string | null>(initialError)
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState<"all" | FeedbackCategory>("all")

  useEffect(() => {
    setFeedback(initialFeedback)
    setError(initialError)
  }, [initialFeedback, initialError])

  const filtered = feedback.filter((f) => {
    if (category !== "all" && f.category !== category) return false
    if (
      query &&
      !`${f.email} ${f.message}`.toLowerCase().includes(query.toLowerCase())
    )
      return false
    return true
  })

  return (
    <Card>
      <CardContent className="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
          <Search className="size-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search feedback…"
            className="h-8 w-64"
          />
          <Select
            value={category}
            onValueChange={(v) =>
              setCategory((v ?? "all") as "all" | FeedbackCategory)
            }
          >
            <SelectTrigger className="h-8 w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              <SelectItem value="bug">bug</SelectItem>
              <SelectItem value="idea">idea</SelectItem>
              <SelectItem value="question">question</SelectItem>
              <SelectItem value="other">other</SelectItem>
            </SelectContent>
          </Select>
          <span className="ml-auto text-xs text-muted-foreground">
            {filtered.length} of {feedback.length}
          </span>
        </div>
        {error && <p className="px-4 py-2 text-sm text-destructive">{error}</p>}
        {!canView && !error && (
          <p className="px-4 py-2 text-sm text-amber-700 dark:text-amber-400">
            Only owner/admin of {orgName ?? "the active organization"} can read
            feedback. You can still send some from the{" "}
            <Link href="/help" className="underline">
              Help page
            </Link>
            .
          </p>
        )}
        {canView && filtered.length === 0 && !error ? (
          <div className="flex flex-col items-center gap-2 px-4 py-12 text-sm text-muted-foreground">
            <Inbox className="size-8" />
            No feedback yet — submissions from the{" "}
            <Link href="/help" className="underline">
              Help page
            </Link>{" "}
            appear here.
          </div>
        ) : (
          canView && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Category</TableHead>
                  <TableHead>From</TableHead>
                  <TableHead>Message</TableHead>
                  <TableHead>When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((f) => (
                  <TableRow key={f.id}>
                    <TableCell>
                      <Badge variant={CATEGORY_VARIANT[f.category]}>
                        {f.category}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">{f.email}</TableCell>
                    <TableCell className="max-w-xl text-sm whitespace-pre-wrap">
                      {f.message}
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap text-muted-foreground">
                      {formatDate(f.createdAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )
        )}
      </CardContent>
    </Card>
  )
}
