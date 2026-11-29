import { PageHeader } from "@/components/page-header"
import { PayoutsClient } from "@/components/payouts-client"
import {
  getBalance,
  getPayouts,
  type Balance,
  type Payout,
  getActiveOrg,
} from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function PayoutsPage() {
  const active = await getActiveOrg().catch(() => null)
  const activeOrgId = active?.org.id ?? null
  let balance: Balance | null = null
  let payouts: Payout[] = []
  let error: string | null = null
  try {
    if (activeOrgId) {
      ;[balance, payouts] = await Promise.all([
        getBalance(activeOrgId),
        getPayouts(activeOrgId),
      ])
    } else {
      error = "No active organization selected"
    }
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load balance"
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Balance & payouts"
        description="Available balance (succeeded − refunded − paid payouts) and withdrawals for the active organization."
      />
      <PayoutsClient
        orgId={activeOrgId}
        initialBalance={balance}
        initialPayouts={payouts}
        initialError={error}
      />
    </div>
  )
}
