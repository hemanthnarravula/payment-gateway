import { HelpClient } from "@/components/help-client"
import { PageHeader } from "@/components/page-header"
import { getActiveOrg } from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function HelpPage() {
  const active = await getActiveOrg().catch(() => null)
  const activeOrgId = active?.org.id ?? null

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Help"
        description="Docs, common questions, and a way to send us feedback."
      />
      <HelpClient orgId={activeOrgId} orgName={active?.org.name ?? null} />
    </div>
  )
}
