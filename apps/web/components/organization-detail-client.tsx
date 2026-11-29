"use client"

import {
  ArrowRight,
  Check,
  Copy,
  KeyRound,
  Palette,
  Plug,
  ScrollText,
  Trash2,
  UserPlus,
  Webhook,
} from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Checkbox } from "@workspace/ui/components/checkbox"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import type {
  ApiKeyInfo,
  AuditLogEntry,
  OrgDetail,
  PspConnectionInfo,
  PspMode,
  PspProvider,
  Role,
  WebhookEndpointInfo,
} from "@/lib/api"

const roles: Role[] = ["owner", "admin", "member"]
const canManage = (role: Role) => role === "owner" || role === "admin"

const pspProviders: PspProvider[] = ["cybersource", "adyen"]
const pspModes: PspMode[] = ["test", "live"]

const credentialFields: Record<
  PspProvider,
  { key: string; label: string; required?: boolean; secret?: boolean }[]
> = {
  cybersource: [
    { key: "merchantId", label: "Merchant ID", required: true },
    { key: "keyId", label: "API key ID", required: true },
    { key: "secretKey", label: "Secret key", required: true, secret: true },
  ],
  adyen: [
    {
      key: "apiKey",
      label: "API key (x-api-key)",
      required: true,
      secret: true,
    },
    { key: "merchantAccount", label: "Merchant account", required: true },
    { key: "clientKey", label: "Client key (for hosted UI)", required: false },
  ],
}

function CopyableKey({ rawKey }: { rawKey: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-center gap-2 rounded-md border bg-muted/50 p-2">
      <code className="flex-1 truncate font-mono text-xs">{rawKey}</code>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Copy API key"
        onClick={() => {
          navigator.clipboard.writeText(rawKey)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  )
}

export function OrganizationDetailClient({
  org: initialOrg,
  keys: initialKeys,
  psp: initialPsp,
  webhooks: initialWebhooks,
  audit: initialAudit,
  selfId,
}: {
  org: OrgDetail
  keys: ApiKeyInfo[]
  psp: PspConnectionInfo[]
  webhooks: WebhookEndpointInfo[]
  audit: AuditLogEntry[]
  selfId: string
}) {
  const router = useRouter()
  const [org, setOrg] = useState(initialOrg)
  const [keys, setKeys] = useState(initialKeys)
  const [psp, setPsp] = useState(initialPsp)
  const [webhooks, setWebhooks] = useState(initialWebhooks)
  const [audit, setAudit] = useState(initialAudit)

  // Re-sync when the server re-renders with new props (e.g. org switch via router.refresh())
  useEffect(() => {
    setOrg(initialOrg)
    setKeys(initialKeys)
    setPsp(initialPsp)
    setWebhooks(initialWebhooks)
    setAudit(initialAudit)
  }, [initialOrg, initialKeys, initialPsp, initialWebhooks, initialAudit])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [memberEmail, setMemberEmail] = useState("")
  const [memberRole, setMemberRole] = useState<Role>("member")
  const [keyName, setKeyName] = useState("")
  const [newRawKey, setNewRawKey] = useState<string | null>(null)

  // PSP form state
  const [pspName, setPspName] = useState("")
  const [pspProvider, setPspProvider] = useState<PspProvider>("cybersource")
  const [pspMode, setPspMode] = useState<PspMode>("test")
  const [pspIsDefault, setPspIsDefault] = useState(false)
  const [pspCreds, setPspCreds] = useState<Record<string, string>>({})

  // Branding form state (hosted checkout appearance)
  const [logoUrl, setLogoUrl] = useState(initialOrg.logoUrl ?? "")
  const [accentColor, setAccentColor] = useState(initialOrg.accentColor ?? "")

  async function saveBranding(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await call(`/api/organizations/${org.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          logoUrl: logoUrl.trim() || null,
          accentColor: accentColor.trim() || null,
        }),
      })
      await reload()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save branding")
    } finally {
      setBusy(false)
    }
  }

  // Webhook form state

  const manage = canManage(org.role)

  async function reload() {
    const auditRes = await fetch(`/api/audit-logs?orgId=${org.id}&limit=50`)
    if (auditRes.ok)
      setAudit(((await auditRes.json()) as { data: AuditLogEntry[] }).data)

    const [orgRes, keysRes, pspRes, whRes] = await Promise.all([
      fetch(`/api/organizations/${org.id}`),
      fetch(`/api/keys?orgId=${org.id}`),
      fetch(`/api/psp-connections?orgId=${org.id}`),
      fetch(`/api/webhooks?orgId=${org.id}`),
    ])
    if (orgRes.ok) setOrg(((await orgRes.json()) as { data: OrgDetail }).data)
    if (keysRes.ok)
      setKeys(((await keysRes.json()) as { data: ApiKeyInfo[] }).data)
    if (pspRes.ok)
      setPsp(((await pspRes.json()) as { data: PspConnectionInfo[] }).data)
    if (whRes.ok)
      setWebhooks(
        ((await whRes.json()) as { data: WebhookEndpointInfo[] }).data
      )
  }

  async function call(path: string, init?: RequestInit) {
    const res = await fetch(path, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    })
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      throw new Error(body?.error ?? `API responded ${res.status}`)
    }
    return res
  }

  async function addMember(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await call(`/api/organizations/${org.id}/members`, {
        method: "POST",
        body: JSON.stringify({ email: memberEmail, role: memberRole }),
      })
      setMemberEmail("")
      await reload()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add member")
    } finally {
      setBusy(false)
    }
  }

  async function changeRole(userId: string, role: Role) {
    setError(null)
    try {
      await call(`/api/organizations/${org.id}/members/${userId}`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      })
      await reload()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change role")
    }
  }

  async function removeMember(userId: string) {
    setError(null)
    try {
      await call(`/api/organizations/${org.id}/members/${userId}`, {
        method: "DELETE",
      })
      await reload()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove member")
    }
  }

  async function createKey(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await call("/api/keys", {
        method: "POST",
        body: JSON.stringify({ orgId: org.id, name: keyName }),
      })
      const body = (await res.json()) as { data: { rawKey: string } }
      setNewRawKey(body.data.rawKey)
      setKeyName("")
      await reload()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create key")
    } finally {
      setBusy(false)
    }
  }

  async function revokeKey(id: string) {
    setError(null)
    try {
      await call(`/api/keys/${id}`, { method: "DELETE" })
      await reload()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke key")
    }
  }

  async function createPsp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const credentials: Record<string, string> = {}
      for (const field of credentialFields[pspProvider]) {
        const value = pspCreds[field.key] ?? ""
        if (field.required && !value) {
          throw new Error(`${field.label} is required`)
        }
        if (value) credentials[field.key] = value
      }
      await call("/api/psp-connections", {
        method: "POST",
        body: JSON.stringify({
          orgId: org.id,
          provider: pspProvider,
          name: pspName,
          mode: pspMode,
          credentials,
          isDefault: pspIsDefault,
        }),
      })
      setPspName("")
      setPspCreds({})
      setPspIsDefault(false)
      await reload()
      router.refresh()
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save PSP connection"
      )
    } finally {
      setBusy(false)
    }
  }

  async function removePsp(id: string) {
    setError(null)
    try {
      await call(`/api/psp-connections/${id}`, { method: "DELETE" })
      await reload()
      router.refresh()
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to remove PSP connection"
      )
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {error && <p className="text-sm text-destructive">{error}</p>}

      {manage && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Palette className="size-4" /> Checkout branding
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={saveBranding}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="logoUrl">Logo URL</Label>
                <Input
                  id="logoUrl"
                  type="url"
                  placeholder="https://acme.com/logo.png"
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  className="w-72"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="accentColor">Accent color</Label>
                <Input
                  id="accentColor"
                  placeholder="#2563eb"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="w-32 font-mono"
                />
              </div>
              <Button type="submit" variant="outline" disabled={busy}>
                Save branding
              </Button>
              {org.logoUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={org.logoUrl}
                  alt="logo preview"
                  className="size-8 rounded object-contain"
                />
              )}
            </form>
            <p className="mt-2 text-xs text-muted-foreground">
              Shown on the hosted checkout page (/pay/&lt;id&gt;): logo, org
              name, and accent color on the pay button.
            </p>
          </CardContent>
        </Card>
      )}

      {newRawKey && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="size-4" /> New API key — copy it now
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">
              This is the only time the raw key is shown. Store it somewhere
              safe.
            </p>
            <CopyableKey rawKey={newRawKey} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Members</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {manage && (
            <form
              onSubmit={addMember}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="memberEmail">Add member by email</Label>
                <Input
                  id="memberEmail"
                  type="email"
                  required
                  placeholder="teammate@acme.com"
                  value={memberEmail}
                  onChange={(e) => setMemberEmail(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>Role</Label>
                <Select
                  value={memberRole}
                  onValueChange={(v) => setMemberRole(v as Role)}
                >
                  <SelectTrigger className="w-32">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roles.map((r) => (
                      <SelectItem key={r} value={r}>
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button type="submit" disabled={busy}>
                <UserPlus /> Add
              </Button>
            </form>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {org.members.map((m) => (
                <TableRow key={m.membership.id}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium">{m.user.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {m.user.email}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    {manage && m.membership.userId !== selfId ? (
                      <Select
                        value={m.membership.role}
                        onValueChange={(v) =>
                          changeRole(m.membership.userId, v as Role)
                        }
                      >
                        <SelectTrigger className="w-32">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {roles.map((r) => (
                            <SelectItem
                              key={r}
                              value={r}
                              disabled={r === "owner" && org.role !== "owner"}
                            >
                              {r}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Badge
                        variant={
                          m.membership.role === "owner"
                            ? "default"
                            : m.membership.role === "admin"
                              ? "secondary"
                              : "outline"
                        }
                      >
                        {m.membership.role}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {manage && m.membership.userId !== selfId && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${m.user.email}`}
                        onClick={() => removeMember(m.membership.userId)}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Plug className="size-4" /> Payment providers (PSP)
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Store your Cybersource or Adyen REST credentials per organization.
            Secrets are write-only — the API never returns them. Charges route
            through the default connection.
          </p>
          {manage && (
            <form
              onSubmit={createPsp}
              className="flex flex-col gap-3 rounded-md border p-3"
            >
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="pspName">Name</Label>
                  <Input
                    id="pspName"
                    required
                    placeholder="Cybersource test"
                    value={pspName}
                    onChange={(e) => setPspName(e.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>Provider</Label>
                  <Select
                    value={pspProvider}
                    onValueChange={(v) => {
                      setPspProvider(v as PspProvider)
                      setPspCreds({})
                    }}
                  >
                    <SelectTrigger className="w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {pspProviders.map((p) => (
                        <SelectItem key={p} value={p}>
                          {p}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>Mode</Label>
                  <Select
                    value={pspMode}
                    onValueChange={(v) => setPspMode(v as PspMode)}
                  >
                    <SelectTrigger className="w-28">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {pspModes.map((m) => (
                        <SelectItem key={m} value={m}>
                          {m}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2 pb-2">
                  <Checkbox
                    id="pspIsDefault"
                    checked={pspIsDefault}
                    onCheckedChange={(v) => setPspIsDefault(v === true)}
                  />
                  <Label htmlFor="pspIsDefault">Default for charges</Label>
                </div>
                <Button type="submit" disabled={busy}>
                  <Plug /> Save connection
                </Button>
              </div>
              <div className="flex flex-wrap gap-3">
                {credentialFields[pspProvider].map((field) => (
                  <div key={field.key} className="flex flex-col gap-1.5">
                    <Label htmlFor={`psp-${field.key}`}>
                      {field.label}
                      {field.required && " *"}
                    </Label>
                    <Input
                      id={`psp-${field.key}`}
                      type={field.secret ? "password" : "text"}
                      autoComplete="off"
                      required={field.required}
                      value={pspCreds[field.key] ?? ""}
                      onChange={(e) =>
                        setPspCreds((prev) => ({
                          ...prev,
                          [field.key]: e.target.value,
                        }))
                      }
                    />
                  </div>
                ))}
              </div>
            </form>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>Mode</TableHead>
                <TableHead>Credentials</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {psp.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="text-center text-muted-foreground"
                  >
                    No PSP connections yet.
                  </TableCell>
                </TableRow>
              )}
              {psp.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">
                    {p.name}
                    {p.isDefault && (
                      <Badge className="ml-2" variant="default">
                        default
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary">{p.provider}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={p.mode === "live" ? "destructive" : "outline"}
                    >
                      {p.mode}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {p.credentialFields.join(", ")}
                  </TableCell>
                  <TableCell className="text-right">
                    {manage && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${p.name}`}
                        onClick={() => removePsp(p.id)}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2">
            <Webhook className="size-4" /> Webhooks
          </CardTitle>
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/webhooks" />}
          >
            Manage in Webhooks <ArrowRight />
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            {webhooks.length === 0
              ? "No webhook endpoints yet — add one on the Webhooks page to receive signed payment events."
              : `${webhooks.length} endpoint${webhooks.length === 1 ? "" : "s"} (${webhooks.filter((w) => w.active).length} active) — manage, test and inspect deliveries on the Webhooks page.`}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>API keys</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {manage && (
            <form onSubmit={createKey} className="flex items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="keyName">New key name</Label>
                <Input
                  id="keyName"
                  required
                  placeholder="production server"
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={busy}>
                <KeyRound /> Create key
              </Button>
            </form>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Key</TableHead>
                <TableHead>Scopes</TableHead>
                <TableHead>Last used</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {keys.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="text-center text-muted-foreground"
                  >
                    No API keys yet.
                  </TableCell>
                </TableRow>
              )}
              {keys.map((k) => (
                <TableRow key={k.id}>
                  <TableCell className="font-medium">{k.name}</TableCell>
                  <TableCell className="font-mono text-xs">
                    {k.keyPrefix}…
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {k.scopes.map((s) => (
                        <Badge key={s} variant="outline">
                          {s}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {k.lastUsedAt
                      ? new Date(k.lastUsedAt).toLocaleString()
                      : "never"}
                  </TableCell>
                  <TableCell className="text-right">
                    {manage && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Revoke ${k.name}`}
                        onClick={() => revokeKey(k.id)}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ScrollText className="size-4" /> Audit log
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Action</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Resource</TableHead>
                <TableHead>IP</TableHead>
                <TableHead>At</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {audit.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="text-center text-muted-foreground"
                  >
                    No audit entries yet.
                  </TableCell>
                </TableRow>
              )}
              {audit.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>
                    <code className="font-mono text-xs">{a.action}</code>
                  </TableCell>
                  <TableCell className="text-sm">
                    {a.actorEmail ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {a.resourceType
                      ? `${a.resourceType} ${a.resourceId?.slice(0, 8) ?? ""}`
                      : "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {a.ip ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs whitespace-nowrap text-muted-foreground">
                    {new Date(a.createdAt).toLocaleString()}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
