"use client"

import { Apple, CheckCircle2, CreditCard, Lock, Wallet } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Separator } from "@workspace/ui/components/separator"
import {
  formatAmount,
  formatDate,
  statusVariant,
} from "@workspace/ui/lib/format"

import {
  getSavedMethods,
  type CheckoutTransaction,
  type SavedMethod,
} from "@/lib/api"

function formatCardNumber(value: string) {
  return value
    .replace(/\D/g, "")
    .slice(0, 19)
    .replace(/(\d{4})(?=\d)/g, "$1 ")
}

type FlexContext = {
  captureContext: string
  clientLibrary: string
  clientLibraryIntegrity: string | null
}

// Minimal typings for the Cybersource Flex Microform global (`Flex`)
type FlexField = { load: (selector: string) => void }
type FlexMicroform = {
  createField: (name: string, opts?: { placeholder?: string }) => FlexField
  createToken: (
    options: { expirationMonth: string; expirationYear: string },
    cb: (err: Error | null, token?: string) => void
  ) => void
}
type FlexGlobal = {
  new (captureContext: string): { microform: (opts?: unknown) => FlexMicroform }
}

const fieldStyles = {
  input: { "font-size": "14px", color: "inherit" },
  valid: { color: "var(--primary)" },
  invalid: { color: "var(--destructive)" },
}

export function CheckoutClient({ tx }: { tx: CheckoutTransaction }) {
  const [name, setName] = useState("")
  const [number, setNumber] = useState("")
  const [exp, setExp] = useState("")
  const [cvc, setCvc] = useState("")
  // optional billing address (AVS) — sent with the payment, stored on the transaction
  const [billLine1, setBillLine1] = useState("")
  const [billCity, setBillCity] = useState("")
  const [billState, setBillState] = useState("")
  const [billPostal, setBillPostal] = useState("")
  const [billCountry, setBillCountry] = useState("US")
  const [expMonth, setExpMonth] = useState("12")
  const [expYear, setExpYear] = useState(String(new Date().getFullYear() + 5))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<CheckoutTransaction | null>(null)
  const [redirectUrl, setRedirectUrl] = useState<string | null>(null)
  const [savedMethods, setSavedMethods] = useState<SavedMethod[]>([])

  const paid =
    result?.status === "succeeded" ||
    result?.status === "requires_capture" ||
    tx.status === "succeeded" ||
    tx.status === "requires_capture"
  const view = result ?? tx
  const walletMethods = ["apple_pay", "google_pay"] as const
  const payable =
    (view.status === "pending" || view.status === "failed") &&
    (view.paymentMethod === "card" ||
      (walletMethods as readonly string[]).includes(view.paymentMethod))
  const cardFormVisible = payable && view.paymentMethod === "card"
  const brand = tx.brand
  const accent = brand?.accentColor ?? undefined

  // Flex Microform state: "loading" | "ready" | "fallback"
  const [flex, setFlex] = useState<"loading" | "ready" | "fallback">("loading")
  const microformRef = useRef<FlexMicroform | null>(null)

  // Load this customer's saved payment methods (only when the session is payable)
  useEffect(() => {
    if (!payable) return
    let cancelled = false
    getSavedMethods(tx.id, tx.customerEmail)
      .then((methods) => {
        if (!cancelled) setSavedMethods(methods)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [tx.id, tx.customerEmail, payable])

  // Try to set up Cybersource Flex Microform (hosted card fields → transient token)
  useEffect(() => {
    if (!cardFormVisible) return
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch(`/api/checkout/${tx.id}/flex-context`, {
          method: "POST",
        })
        if (!res.ok) throw new Error(`flex-context ${res.status}`)
        const { data } = (await res.json()) as { data: FlexContext }
        if (cancelled) return
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script")
          script.src = data.clientLibrary
          if (data.clientLibraryIntegrity) {
            script.integrity = data.clientLibraryIntegrity
            script.crossOrigin = "anonymous"
          }
          script.onload = () => resolve()
          script.onerror = () =>
            reject(new Error("failed to load Flex client library"))
          document.head.appendChild(script)
        })
        if (cancelled) return
        const FlexCtor = (window as unknown as { Flex: FlexGlobal }).Flex
        const flexInstance = new FlexCtor(data.captureContext)
        const microform = flexInstance.microform({ styles: fieldStyles })
        microform
          .createField("number", { placeholder: "Enter card number" })
          .load("#flex-number")
        microform
          .createField("securityCode", { placeholder: "•••" })
          .load("#flex-cvc")
        microformRef.current = microform
        setFlex("ready")
      } catch {
        if (!cancelled) setFlex("fallback")
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tx.id])

  async function postPay(payload: unknown) {
    const res = await fetch(`/api/checkout/${tx.id}/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    const body = await res.json().catch(() => null)
    if (!res.ok) {
      if (res.status === 402 && body?.data) {
        setResult({ ...tx, ...body.data })
      }
      throw new Error(body?.error ?? `Payment failed (${res.status})`)
    }
    // pay payload carries only status/reference/metadata — keep the original amount etc.
    setResult({ ...tx, ...(body.data as Partial<CheckoutTransaction>) })
    const redirect = (body.data as { redirectUrl?: string | null })?.redirectUrl
    if (redirect) {
      setRedirectUrl(redirect)
      // Stripe-style: send the customer back to the merchant after a short beat
      setTimeout(() => {
        window.location.href = redirect
      }, 4000)
    }
  }

  function billingPayload() {
    if (!billLine1 || !billCity || !billPostal) return undefined
    return {
      line1: billLine1,
      city: billCity,
      state: billState || undefined,
      postalCode: billPostal,
      country: billCountry,
    }
  }

  async function payWithMicroform() {
    const microform = microformRef.current
    if (!microform) return
    const token: string = await new Promise((resolve, reject) => {
      microform.createToken(
        { expirationMonth: expMonth, expirationYear: expYear },
        (err, token) =>
          err || !token
            ? reject(err ?? new Error("tokenization failed"))
            : resolve(token)
      )
    })
    await postPay({ transientToken: token, billing: billingPayload() })
  }

  async function payWithWallet(wallet: "apple_pay" | "google_pay") {
    setBusy(true)
    setError(null)
    try {
      await postPay({ wallet })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment failed")
    } finally {
      setBusy(false)
    }
  }

  async function payWithSaved(methodId: string) {
    setBusy(true)
    setError(null)
    try {
      await postPay({ paymentMethodId: methodId })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment failed")
    } finally {
      setBusy(false)
    }
  }

  async function pay(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (flex === "ready") {
        await payWithMicroform()
      } else {
        const [mm, yy] = exp.split("/")
        await postPay({
          card: {
            name,
            number,
            expMonth: Number(mm),
            expYear: Number(`20${yy}`),
            cvc,
            billing: billingPayload(),
          },
        })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment failed")
    } finally {
      setBusy(false)
    }
  }

  const cardMeta = (
    view.metadata as { card?: { brand?: string; last4?: string } } | null
  )?.card
  const walletMeta = (view.metadata as { wallet?: { type?: string } } | null)
    ?.wallet

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          <span className="flex items-center gap-2">
            {brand?.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={brand.logoUrl}
                alt={brand.name}
                className="size-6 rounded object-contain"
              />
            ) : (
              <span
                className="flex size-6 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground"
                style={accent ? { backgroundColor: accent } : undefined}
              >
                {(brand?.name ?? "P").slice(0, 1).toUpperCase()}
              </span>
            )}
            {brand?.name ?? "Checkout"}
          </span>
          <Badge variant={statusVariant[view.status]}>{view.status}</Badge>
        </CardTitle>
        <CardDescription>
          {view.description ?? "Order"} for{" "}
          <span className="font-medium text-foreground">
            {view.customerEmail}
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {tx.testMode && payable && (
          <p className="rounded-md bg-amber-500/10 px-2 py-1 text-center text-xs text-amber-700 dark:text-amber-400">
            Test mode — use card 4242 4242 4242 4242 (any future expiry, any
            CVC)
          </p>
        )}
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-muted-foreground">Amount due</span>
          <span className="text-2xl font-semibold tabular-nums">
            {formatAmount(view.amount, view.currency)}
          </span>
        </div>
        <Separator />

        {paid ? (
          <div className="flex flex-col items-center gap-2 py-4 text-center">
            <CheckCircle2 className="size-10 text-primary" />
            <p className="font-medium">Payment successful</p>
            <p className="text-sm text-muted-foreground">
              Reference {view.providerReference ?? "—"}
              {cardMeta && (
                <>
                  {" "}
                  · {cardMeta.brand} •••• {cardMeta.last4}
                </>
              )}
              {walletMeta?.type && <> · {walletMeta.type.replace("_", " ")}</>}
            </p>
            {(redirectUrl ?? tx.successUrl) && (
              <Button
                className="mt-2"
                nativeButton={false}
                render={
                  <a
                    href={
                      redirectUrl ??
                      (tx.successUrl
                        ? `${tx.successUrl}${tx.successUrl.includes("?") ? "&" : "?"}session_id=${tx.id}`
                        : "#")
                    }
                  />
                }
              >
                Return to merchant{redirectUrl ? " (redirecting…)" : ""}
              </Button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {savedMethods.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  Saved payment methods
                </span>
                {savedMethods.map((m) => (
                  <Button
                    key={m.id}
                    type="button"
                    variant="outline"
                    className="justify-start"
                    disabled={busy}
                    onClick={() => payWithSaved(m.id)}
                    style={accent ? { borderColor: accent } : undefined}
                  >
                    <CreditCard className="size-4" />
                    {m.brand ?? "card"} •••• {m.last4 ?? "****"}
                  </Button>
                ))}
                {cardFormVisible && <Separator className="my-1" />}
              </div>
            )}
            {payable &&
              (view.paymentMethod === "apple_pay" ||
                view.paymentMethod === "card") && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full bg-black text-white hover:bg-black/90 hover:text-white dark:bg-white dark:text-black dark:hover:bg-white/90 dark:hover:text-black"
                  disabled={busy}
                  onClick={() => payWithWallet("apple_pay")}
                >
                  <Apple className="size-4" /> Apple Pay
                </Button>
              )}
            {payable &&
              (view.paymentMethod === "google_pay" ||
                view.paymentMethod === "card") && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={busy}
                  onClick={() => payWithWallet("google_pay")}
                >
                  <Wallet className="size-4" /> Google Pay
                </Button>
              )}
            {error && <p className="text-sm text-destructive">{error}</p>}
            {cardFormVisible && (
              <form onSubmit={pay} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="cardName">Name on card</Label>
                  <Input
                    id="cardName"
                    required
                    autoComplete="cc-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>

                {flex === "ready" ? (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <Label>Card number</Label>
                      <div
                        id="flex-number"
                        className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                      />
                    </div>
                    <div className="flex gap-3">
                      <div className="flex flex-1 flex-col gap-1.5">
                        <Label>Expiry</Label>
                        <div className="flex gap-2">
                          <Select
                            value={expMonth}
                            onValueChange={(v) => v && setExpMonth(v)}
                          >
                            <SelectTrigger className="w-full">
                              <SelectValue placeholder="MM" />
                            </SelectTrigger>
                            <SelectContent>
                              {Array.from({ length: 12 }, (_, i) =>
                                String(i + 1).padStart(2, "0")
                              ).map((m) => (
                                <SelectItem key={m} value={m}>
                                  {m}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Select
                            value={expYear}
                            onValueChange={(v) => v && setExpYear(v)}
                          >
                            <SelectTrigger className="w-full">
                              <SelectValue placeholder="YYYY" />
                            </SelectTrigger>
                            <SelectContent>
                              {Array.from({ length: 12 }, (_, i) =>
                                String(new Date().getFullYear() + i)
                              ).map((y) => (
                                <SelectItem key={y} value={y}>
                                  {y}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <div className="flex flex-1 flex-col gap-1.5">
                        <Label>Security code</Label>
                        <div
                          id="flex-cvc"
                          className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="cardNumber">Card number</Label>
                      <div className="relative">
                        <Input
                          id="cardNumber"
                          required
                          inputMode="numeric"
                          placeholder="4242 4242 4242 4242"
                          value={number}
                          onChange={(e) =>
                            setNumber(formatCardNumber(e.target.value))
                          }
                          className="pr-10"
                        />
                        <CreditCard className="absolute top-2.5 right-3 size-4 text-muted-foreground" />
                      </div>
                    </div>
                    <div className="flex gap-3">
                      <div className="flex flex-1 flex-col gap-1.5">
                        <Label htmlFor="cardExp">Expiry (MM/YY)</Label>
                        <Input
                          id="cardExp"
                          required
                          inputMode="numeric"
                          placeholder="12/28"
                          value={exp}
                          onChange={(e) => {
                            const digits = e.target.value
                              .replace(/\D/g, "")
                              .slice(0, 4)
                            setExp(
                              digits.length > 2
                                ? `${digits.slice(0, 2)}/${digits.slice(2)}`
                                : digits
                            )
                          }}
                        />
                      </div>
                      <div className="flex flex-1 flex-col gap-1.5">
                        <Label htmlFor="cardCvc">CVC</Label>
                        <Input
                          id="cardCvc"
                          required
                          inputMode="numeric"
                          placeholder="123"
                          value={cvc}
                          onChange={(e) =>
                            setCvc(
                              e.target.value.replace(/\D/g, "").slice(0, 4)
                            )
                          }
                        />
                      </div>
                    </div>
                  </>
                )}

                <div className="flex flex-col gap-3 border-t pt-3">
                  <span className="text-xs font-medium text-muted-foreground">
                    Billing address (optional — used for AVS checks)
                  </span>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="billLine1">Street</Label>
                    <Input
                      id="billLine1"
                      autoComplete="billing street-address"
                      placeholder="123 Main St"
                      value={billLine1}
                      onChange={(e) => setBillLine1(e.target.value)}
                    />
                  </div>
                  <div className="flex gap-3">
                    <div className="flex flex-1 flex-col gap-1.5">
                      <Label htmlFor="billCity">City</Label>
                      <Input
                        id="billCity"
                        autoComplete="billing address-level2"
                        placeholder="Springfield"
                        value={billCity}
                        onChange={(e) => setBillCity(e.target.value)}
                      />
                    </div>
                    <div className="flex w-24 flex-col gap-1.5">
                      <Label htmlFor="billState">State</Label>
                      <Input
                        id="billState"
                        autoComplete="billing address-level1"
                        placeholder="CA"
                        value={billState}
                        onChange={(e) => setBillState(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="flex gap-3">
                    <div className="flex flex-1 flex-col gap-1.5">
                      <Label htmlFor="billPostal">Postal code</Label>
                      <Input
                        id="billPostal"
                        autoComplete="billing postal-code"
                        placeholder="90210"
                        value={billPostal}
                        onChange={(e) => setBillPostal(e.target.value)}
                      />
                    </div>
                    <div className="flex w-24 flex-col gap-1.5">
                      <Label htmlFor="billCountry">Country</Label>
                      <Input
                        id="billCountry"
                        autoComplete="billing country"
                        maxLength={2}
                        placeholder="US"
                        value={billCountry}
                        onChange={(e) =>
                          setBillCountry(e.target.value.toUpperCase())
                        }
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="submit"
                    disabled={
                      busy || (flex === "ready" && !microformRef.current)
                    }
                    style={
                      accent
                        ? { backgroundColor: accent, borderColor: accent }
                        : undefined
                    }
                  >
                    {busy
                      ? "Processing…"
                      : `Pay ${formatAmount(view.amount, view.currency)}`}
                  </Button>
                  {tx.cancelUrl && (
                    <Button
                      type="button"
                      variant="ghost"
                      nativeButton={false}
                      render={<a href={tx.cancelUrl} />}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
                <p className="flex items-center justify-center gap-1 text-xs text-muted-foreground">
                  <Lock className="size-3" />
                  {flex === "ready"
                    ? "Card fields are hosted by Cybersource Flex Microform — the PAN never touches our servers."
                    : "Demo mode — test card 4242 4242 4242 4242; 4000 0000 0000 0002 is declined."}
                </p>
              </form>
            )}
            {!cardFormVisible && error === null && (
              <p className="flex items-center justify-center gap-1 text-xs text-muted-foreground">
                <Lock className="size-3" />
                Wallet payment — test mode settles immediately.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
