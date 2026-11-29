import { FeedbackClient } from "@/components/feedback-client"
import { PageHeader } from "@/components/page-header"
import { getActiveOrg, getFeedback, type Feedback } from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function FeedbackPage() {
  const active = await getActiveOrg().catch(() => null)
  const activeOrgId = active?.org.id ?? null
  const canView = active?.role === "owner" || active?.role === "admin"
  let feedback: Feedback[] = []
  let error: string | null = null
  try {
    if (activeOrgId && canView) {
      feedback = await getFeedback(activeOrgId)
    } else if (!activeOrgId) {
      error = "No organization yet — create one under Organizations"
    } else {
      error = `Your role in ${active?.org.name ?? "the active org"} is ${active?.role ?? "unknown"} — only owner/admin can read feedback.`
    }
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load feedback"
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Feedback"
        description={`Submissions from ${active?.org.name ?? "the active organization"} via the Help page. Owner/admin view.`}
      />
      <FeedbackClient
        orgId={activeOrgId}
        orgName={active?.org.name ?? null}
        canView={canView}
        initialFeedback={feedback}
        initialError={error}
      />
    </div>
  )
}
