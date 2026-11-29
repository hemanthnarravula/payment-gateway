"use client"

import { Building2 } from "lucide-react"
import { useRouter } from "next/navigation"

import { WorkspaceSwitcher } from "@/components/dashboardblocks/app-shell"
import type { OrgWithRole } from "@/lib/api"

export const ACTIVE_ORG_COOKIE = "active_org"

/** Sidebar org switcher — selecting an org stores it in a cookie and refreshes. */
export function OrgSwitcher({
  orgs,
  activeOrgId,
}: {
  orgs: OrgWithRole[]
  activeOrgId: string | null
}) {
  const router = useRouter()
  if (orgs.length === 0) {
    return <span className="text-sm font-semibold">Acme Inc</span>
  }
  return (
    <WorkspaceSwitcher
      value={activeOrgId ?? orgs[0]!.org.id}
      workspaces={orgs.map(({ org, role }) => ({
        id: org.id,
        name: org.name,
        logo: <Building2 />,
        plan: role,
      }))}
      onValueChange={(id) => {
        document.cookie = `${ACTIVE_ORG_COOKIE}=${id}; path=/; max-age=${60 * 60 * 24 * 30}; samesite=lax`
        router.refresh()
      }}
      onCreate={() => router.push("/organizations")}
    />
  )
}
