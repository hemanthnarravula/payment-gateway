import { PageHeader } from "@/components/page-header"
import { PaymentMethodsClient } from "@/components/payment-methods-client"
import {
  getPaymentMethods,
  type SavedPaymentMethod,
  getActiveOrg,
} from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function PaymentMethodsPage() {
  const active = await getActiveOrg().catch(() => null)
  const activeOrgId = active?.org.id ?? null
  let methods: SavedPaymentMethod[] = []
  let error: string | null = null
  try {
    if (activeOrgId) {
      methods = await getPaymentMethods(activeOrgId)
    } else {
      error = "No active organization selected"
    }
  } catch (err) {
    error =
      err instanceof Error ? err.message : "Failed to load payment methods"
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Payment methods"
        description="Saved cards in the active organization — customers can pay with them on checkout links. Tokens are never shown."
      />
      <PaymentMethodsClient
        orgId={activeOrgId}
        initialMethods={methods}
        initialError={error}
      />
    </div>
  )
}
