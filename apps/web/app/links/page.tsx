import { PageHeader } from "@/components/page-header"
import { LinksClient } from "@/components/links-client"
import { getCheckoutSessions, type CheckoutSessionInfo } from "@/lib/api"

export const dynamic = "force-dynamic"

const PAGE_SIZE = 10

export default async function LinksPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; q?: string; status?: string }>
}) {
  const { page: pageParam, q, status } = await searchParams
  const page = Math.max(1, Number(pageParam ?? 1) || 1)
  let sessions: CheckoutSessionInfo[] = []
  let total = 0
  let error: string | null = null
  try {
    const result = await getCheckoutSessions({
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE,
      q,
      status,
    })
    sessions = result.sessions
    total = result.total
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load payment links"
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Payment links"
        description={`Hosted checkout links — the link contains the checkout session id. ${total} total${q ? ` matching “${q}”` : ""}`}
      />
      <LinksClient
        initialSessions={sessions}
        initialError={error}
        total={total}
        page={page}
        pageSize={PAGE_SIZE}
        q={q ?? ""}
        status={status ?? ""}
      />
    </div>
  )
}
