import { cookies } from "next/headers"

import { OverviewClient } from "@/components/overview-client"
import { PageHeader } from "@/components/page-header"
import {
  getBalance,
  getDisputes,
  getStats,
  getTransactionsPage,
  type Balance,
  type Dispute,
} from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function OverviewPage() {
  const cookieStore = await cookies()
  const activeOrgId = cookieStore.get("active_org")?.value ?? null
  let stats: Awaited<ReturnType<typeof getStats>> | null = null
  let recent: Awaited<ReturnType<typeof getTransactionsPage>>["transactions"] =
    []
  let balance: Balance | null = null
  let disputes: Dispute[] = []
  let error: string | null = null
  try {
    const [s, page, bal, disp] = await Promise.all([
      getStats(),
      getTransactionsPage({ limit: 8, offset: 0 }),
      activeOrgId ? getBalance(activeOrgId) : Promise.resolve(null),
      activeOrgId ? getDisputes(activeOrgId) : Promise.resolve([] as Dispute[]),
    ])
    stats = s
    recent = page.transactions
    balance = bal
    disputes = disp
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load overview"
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Overview"
        description={
          error
            ? `Could not load stats — ${error}`
            : "Payments activity for the active organization"
        }
      />
      {stats && (
        <OverviewClient
          stats={stats}
          recent={recent}
          balance={balance}
          disputes={disputes}
        />
      )}
    </div>
  )
}
