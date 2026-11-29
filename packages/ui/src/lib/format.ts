/**
 * Shared payment-domain helpers used by the dashboard (apps/web) and the
 * hosted checkout (apps/checkout). The SDK keeps its own copy of the status
 * union (zero-dependency package) — keep the values in sync.
 */

export type PaymentStatus =
  | "pending"
  | "processing"
  | "succeeded"
  | "failed"
  | "refunded"
  | "canceled"
  | "expired"
  | "requires_capture"

export type StatusVariant = "default" | "secondary" | "destructive" | "outline"

export const statusVariant: Record<PaymentStatus, StatusVariant> = {
  succeeded: "default",
  pending: "secondary",
  processing: "secondary",
  failed: "destructive",
  refunded: "outline",
  canceled: "outline",
  expired: "outline",
  requires_capture: "secondary",
}

export function formatAmount(amount: number, currency: string): string {
  if (!currency || currency.length !== 3) {
    return `${amount.toFixed(2)}${currency ? ` ${currency}` : ""}`
  }
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
    }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${currency}`
  }
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso))
}
