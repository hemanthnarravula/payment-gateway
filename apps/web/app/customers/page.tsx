import { CustomersClient } from "@/components/customers-client"
import { PageHeader } from "@/components/page-header"
import { getCustomers, type CustomerSummary } from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function CustomersPage() {
  let customers: CustomerSummary[] = []
  let error: string | null = null
  try {
    customers = await getCustomers()
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load customers"
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Customers"
        description="Derived from transactions in the active organization — grouped by customer email."
      />
      <CustomersClient initialCustomers={customers} initialError={error} />
    </div>
  )
}
