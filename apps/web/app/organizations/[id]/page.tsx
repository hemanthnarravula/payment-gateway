import { notFound } from "next/navigation"

import { OrganizationDetailClient } from "@/components/organization-detail-client"
import { PageHeader } from "@/components/page-header"
import {
  getApiKeys,
  getAuditLogs,
  getMe,
  getOrganization,
  getPspConnections,
  getWebhooks,
  type ApiKeyInfo,
  type AuditLogEntry,
  type OrgDetail,
  type PspConnectionInfo,
  type WebhookEndpointInfo,
} from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function OrganizationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  let org: OrgDetail | null = null
  let keys: ApiKeyInfo[] = []
  let psp: PspConnectionInfo[] = []
  let webhooks: WebhookEndpointInfo[] = []
  let audit: AuditLogEntry[] = []
  let meId = ""
  let error: string | null = null
  try {
    ;[org, keys, psp, webhooks, audit, meId] = await Promise.all([
      getOrganization(id),
      getApiKeys(id).catch(() => [] as ApiKeyInfo[]),
      getPspConnections(id).catch(() => [] as PspConnectionInfo[]),
      getWebhooks(id).catch(() => [] as WebhookEndpointInfo[]),
      getAuditLogs(id).catch(() => [] as AuditLogEntry[]),
      getMe()
        .then((m) => m.id)
        .catch(() => ""),
    ])
  } catch (err) {
    if (err instanceof Error && err.message.includes("404")) notFound()
    error = err instanceof Error ? err.message : "Failed to load organization"
  }

  if (!org) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Organization" description={error ?? "Not found"} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={org.name}
        description={`@${org.slug} — you are ${org.role}`}
      />
      <OrganizationDetailClient
        org={org}
        keys={keys}
        psp={psp}
        webhooks={webhooks}
        audit={audit}
        selfId={meId}
      />
    </div>
  )
}
