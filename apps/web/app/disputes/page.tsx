import { DisputesClient } from "@/components/disputes-client"
import { PageHeader } from "@/components/page-header"
import { getDisputes, type Dispute, getActiveOrg } from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function DisputesPage() {
  const active = await getActiveOrg().catch(() => null)
  const activeOrgId = active?.org.id ?? null
  let disputes: Dispute[] = []
  let error: string | null = null
  try {
    if (activeOrgId) {
      disputes = await getDisputes(activeOrgId)
    } else {
      error = "No active organization selected"
    }
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load disputes"
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Disputes"
        description="Chargebacks raised against transactions in the active organization."
      />
      <DisputesClient
        orgId={activeOrgId}
        initialDisputes={disputes}
        initialError={error}
      />
    </div>
  )
}
