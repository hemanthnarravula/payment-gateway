import { OrganizationsClient } from "@/components/organizations-client"
import { PageHeader } from "@/components/page-header"
import { getOrganizations, type OrgWithRole } from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function OrganizationsPage() {
  let orgs: OrgWithRole[] = []
  let error: string | null = null
  try {
    orgs = await getOrganizations()
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load organizations"
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Organizations"
        description="Workspaces you belong to. Manage members, roles and API keys per org."
      />
      <OrganizationsClient initialOrgs={orgs} initialError={error} />
    </div>
  )
}
