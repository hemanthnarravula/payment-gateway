import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"

export default function CheckoutHomePage() {
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Acme Checkout</CardTitle>
          <CardDescription>
            Hosted checkout pages live at{" "}
            <code className="font-mono text-xs">/pay/&lt;checkout-id&gt;</code>.
            Create one from the main app&apos;s Transactions page (Pay button),
            or paste a payment link below.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Card payments are available now; Apple Pay, Google Pay and other
            wallets will appear here as additional methods.
          </p>
        </CardContent>
      </Card>
    </main>
  )
}
