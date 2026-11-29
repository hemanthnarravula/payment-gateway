import { notFound } from "next/navigation"

import { CheckoutClient } from "@/components/checkout-client"
import { ExpiredCard } from "@/components/expired-card"
import { getCheckoutTransaction } from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function PayPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const view = await getCheckoutTransaction(id)
  if (view.kind === "missing") notFound()
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      {view.kind === "expired" ? (
        <ExpiredCard cancelUrl={view.cancelUrl} />
      ) : (
        <CheckoutClient tx={view.tx} />
      )}
    </main>
  )
}
