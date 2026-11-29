import { PageHeader } from "@/components/page-header"
import { WebhooksClient } from "@/components/webhooks-client"
import {
  getWebhookDeliveries,
  getWebhooks,
  type WebhookDeliveryInfo,
  type WebhookEndpointInfo,
  getActiveOrg,
} from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function WebhooksPage() {
  const active = await getActiveOrg().catch(() => null)
  const activeOrgId = active?.org.id ?? null
  let endpoints: WebhookEndpointInfo[] = []
  let deliveries: WebhookDeliveryInfo[] = []
  let deliveriesTotal = 0
  let error: string | null = null
  try {
    if (activeOrgId) {
      const [eps, dl] = await Promise.all([
        getWebhooks(activeOrgId),
        getWebhookDeliveries(activeOrgId),
      ])
      endpoints = eps
      deliveries = dl.deliveries
      deliveriesTotal = dl.total
    } else {
      error = "No active organization selected"
    }
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load webhooks"
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Webhooks"
        description="Signed events pushed to your endpoints when payments succeed, fail, or are refunded. The signing secret is shown once at creation."
      />
      <WebhooksClient
        orgId={activeOrgId}
        initialEndpoints={endpoints}
        initialDeliveries={deliveries}
        initialDeliveriesTotal={deliveriesTotal}
        initialError={error}
      />
    </div>
  )
}
