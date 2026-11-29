"use client"

import { ArrowRight, Landmark, ReceiptText, ShieldAlert } from "lucide-react"
import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@workspace/ui/components/chart"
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
import {
  formatAmount,
  formatDate,
  statusVariant,
} from "@workspace/ui/lib/format"

import type {
  Balance,
  Dispute,
  Transaction,
  TransactionStats,
  TransactionStatus,
} from "@/lib/api"

function StatCard({
  label,
  value,
  hint,
}: {
  label: string
  value: string
  hint?: string
}) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      {hint && (
        <CardContent className="pt-0">
          <p className="text-xs text-muted-foreground">{hint}</p>
        </CardContent>
      )}
    </Card>
  )
}

export function OverviewClient({
  stats: initialStats,
  recent,
  balance,
  disputes,
}: {
  stats: TransactionStats
  recent: Transaction[]
  balance: Balance | null
  disputes: Dispute[]
}) {
  const [stats, setStats] = useState(initialStats)
  const [days, setDays] = useState(30)
  const [currency, setCurrency] = useState<string>("")

  useEffect(() => {
    setStats(initialStats)
  }, [initialStats])

  // refetch when the range changes
  useEffect(() => {
    let cancelled = false
    fetch(`/api/transactions/stats?days=${days}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (!cancelled && body?.data) setStats(body.data as TransactionStats)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [days])

  const currencies = useMemo(() => {
    const set = new Set<string>()
    for (const s of Object.values(stats.byStatus)) {
      for (const cur of Object.keys(s.volume)) set.add(cur)
    }
    return [...set].sort()
  }, [stats])

  // default to the currency with the most succeeded volume
  const primaryCurrency = currency || currencies[0] || "USD"

  const succeededVolume = stats.byStatus.succeeded?.volume ?? {}
  const succeededCount = stats.byStatus.succeeded?.count ?? 0
  const pendingCount = stats.byStatus.pending?.count ?? 0
  const failedCount = stats.byStatus.failed?.count ?? 0
  const refundedVolume = stats.byStatus.refunded?.volume ?? {}
  const totalCount = Object.values(stats.byStatus).reduce(
    (n, s) => n + s.count,
    0
  )

  const chartData = useMemo(() => {
    return stats.series.map((d) => ({
      date: d.date.slice(5), // MM-DD
      volume: d.volume[primaryCurrency] ?? 0,
      count: Object.values(d.counts).reduce((a, b) => a + b, 0),
    }))
  }, [stats.series, primaryCurrency])

  const chartConfig = {
    volume: { label: `Volume (${primaryCurrency})`, color: "var(--chart-1)" },
  } satisfies ChartConfig

  const openDisputes = disputes.filter((d) => d.status === "open")
  const balanceEntries = balance
    ? Object.entries(balance.currencies).sort(([a], [b]) => a.localeCompare(b))
    : []

  return (
    <div className="flex flex-col gap-6">
      {(balanceEntries.length > 0 || openDisputes.length > 0) && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {balanceEntries.slice(0, 3).map(([cur, v]) => (
            <Link key={cur} href="/payouts">
              <StatCard
                label={`Available balance (${cur})`}
                value={formatAmount(v.available, cur)}
                hint={`${formatAmount(v.pending, cur)} pending`}
              />
            </Link>
          ))}
          <Link href="/disputes">
            <StatCard
              label="Open disputes"
              value={String(openDisputes.length)}
              hint={
                openDisputes.length > 0
                  ? formatAmount(
                      openDisputes.reduce((sum, d) => sum + d.amount, 0),
                      openDisputes[0]?.currency ?? "USD"
                    ) + " at risk"
                  : "no chargebacks open"
              }
            />
          </Link>
        </div>
      )}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label={`Succeeded volume (${primaryCurrency})`}
          value={formatAmount(
            succeededVolume[primaryCurrency] ?? 0,
            primaryCurrency
          )}
          hint={`${succeededCount} payment${succeededCount === 1 ? "" : "s"}`}
        />
        <StatCard
          label="Pending"
          value={String(pendingCount)}
          hint={`${totalCount} total`}
        />
        <StatCard label="Failed" value={String(failedCount)} />
        <StatCard
          label={`Refunded (${primaryCurrency})`}
          value={formatAmount(
            refundedVolume[primaryCurrency] ?? 0,
            primaryCurrency
          )}
        />
      </div>

      <Card>
        <CardHeader className="flex-row items-start justify-between">
          <div>
            <CardTitle>Last {days} days</CardTitle>
            <CardDescription>
              Succeeded volume per day ({primaryCurrency}) — hover for counts
            </CardDescription>
          </div>
          <div className="flex gap-2">
            <Select
              value={currency || "auto"}
              onValueChange={(v) => setCurrency(v === "auto" ? "" : (v ?? ""))}
            >
              <SelectTrigger className="h-8 w-24">
                <SelectValue placeholder="Currency" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Auto</SelectItem>
                {currencies.map((cur) => (
                  <SelectItem key={cur} value={cur}>
                    {cur}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={String(days)}
              onValueChange={(v) => v && setDays(Number(v))}
            >
              <SelectTrigger className="h-8 w-24">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[7, 30, 90].map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {d} days
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {chartData.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No transactions yet — create a payment link to see activity here.
            </p>
          ) : (
            <ChartContainer config={chartConfig} className="h-56 w-full">
              <AreaChart
                data={chartData}
                margin={{ left: 8, right: 8, top: 4, bottom: 0 }}
              >
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  fontSize={11}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  fontSize={11}
                  width={48}
                />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Area
                  type="monotone"
                  dataKey="volume"
                  stroke="var(--chart-1)"
                  fill="var(--chart-1)"
                  fillOpacity={0.15}
                />
              </AreaChart>
            </ChartContainer>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>Recent transactions</CardTitle>
            <CardDescription>
              Latest activity in the active organization
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/transactions" />}
          >
            View all <ArrowRight />
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {recent.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={4}
                    className="text-center text-muted-foreground"
                  >
                    <ReceiptText className="mx-auto mb-2 size-5" />
                    No transactions yet.
                  </TableCell>
                </TableRow>
              )}
              {recent.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="font-medium">
                    {t.customerEmail}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatAmount(t.amount, t.currency)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={statusVariant[t.status]}>{t.status}</Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDate(t.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
