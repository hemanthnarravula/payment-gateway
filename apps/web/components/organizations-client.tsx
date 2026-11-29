"use client"

import { Building2, Plus } from "lucide-react"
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
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"

import type { OrgWithRole, Role } from "@/lib/api"

const roleVariant: Record<Role, "default" | "secondary" | "outline"> = {
  owner: "default",
  admin: "secondary",
  member: "outline",
}

export function OrganizationsClient({
  initialOrgs,
  initialError,
}: {
  initialOrgs: OrgWithRole[]
  initialError: string | null
}) {
  const router = useRouter()
  const [orgs, setOrgs] = useState(initialOrgs)
  const [error, setError] = useState<string | null>(initialError)

  // Re-sync when the server re-renders with new props (e.g. router.refresh())
  useEffect(() => {
    setOrgs(initialOrgs)
    setError(initialError)
  }, [initialOrgs, initialError])
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)

  async function refresh() {
    const res = await fetch("/api/organizations")
    if (res.ok) {
      const body = (await res.json()) as { data: OrgWithRole[] }
      setOrgs(body.data)
      setError(null)
    }
  }

  async function createOrg(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        throw new Error(body?.error ?? `API responded ${res.status}`)
      }
      setName("")
      await refresh()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create org")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>New organization</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={createOrg} className="flex items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="orgName">Name</Label>
              <Input
                id="orgName"
                required
                placeholder="Acme Outlet"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <Button type="submit" disabled={busy}>
              <Plus /> Create
            </Button>
          </form>
        </CardContent>
      </Card>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Slug</TableHead>
                <TableHead>Your role</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {orgs.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={4}
                    className="text-center text-muted-foreground"
                  >
                    No organizations yet.
                  </TableCell>
                </TableRow>
              )}
              {orgs.map(({ org, role }) => (
                <TableRow key={org.id}>
                  <TableCell className="font-medium">
                    <span className="flex items-center gap-2">
                      <Building2 className="size-4 text-muted-foreground" />
                      {org.name}
                    </span>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {org.slug}
                  </TableCell>
                  <TableCell>
                    <Badge variant={roleVariant[role]}>{role}</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      nativeButton={false}
                      render={<Link href={`/organizations/${org.id}`} />}
                    >
                      Manage
                    </Button>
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
