import { ApprovalsClient } from "@/components/approvals-client"
import { PageHeader } from "@/components/page-header"
import { getActiveOrg, getApprovals, type Approval } from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function ApprovalsPage() {
  const active = await getActiveOrg().catch(() => null)
  const activeOrgId = active?.org.id ?? null
  let approvals: Approval[] = []
  let error: string | null = null
  try {
    if (activeOrgId) {
      approvals = await getApprovals(activeOrgId)
    } else {
      error = "No organization yet — create one under Organizations"
    }
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load approvals"
  }

  const canApprove = active?.role === "owner" || active?.role === "admin"

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Approvals"
        description="Refunds and payouts follow a two-person rule: they are requested first, then approved or rejected here by an owner/admin."
      />
      <ApprovalsClient
        orgId={activeOrgId}
        orgName={active?.org.name ?? null}
        role={active?.role ?? null}
        canApprove={canApprove}
        initialApprovals={approvals}
        initialError={error}
      />
    </div>
  )
}
