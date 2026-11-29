"use client"

import { LogOut, Monitor, Moon, Sun, Trash2 } from "lucide-react"
import { useTheme } from "next-themes"
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { toast } from "sonner"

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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { Badge } from "@workspace/ui/components/badge"

import type { Me, SessionInfo } from "@/lib/api"
import { apiFetch } from "@/lib/client"

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso))
}

function ThemeSelect() {
  const { theme, setTheme } = useTheme()
  // next-themes only resolves on the client — render a stable value until
  // mounted so SSR and the first client render match (no hydration mismatch)
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  return (
    <Select
      value={mounted ? (theme ?? "system") : "system"}
      onValueChange={(v) => setTheme(v ?? "system")}
    >
      <SelectTrigger className="w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="light">
          <Sun className="size-4" /> Light
        </SelectItem>
        <SelectItem value="dark">
          <Moon className="size-4" /> Dark
        </SelectItem>
        <SelectItem value="system">
          <Monitor className="size-4" /> System
        </SelectItem>
      </SelectContent>
    </Select>
  )
}

export function SettingsClient({
  initialMe,
  initialSessions,
  initialError,
}: {
  initialMe: Me | null
  initialSessions: SessionInfo[]
  initialError: string | null
}) {
  const router = useRouter()
  const [me, setMe] = useState(initialMe)
  const [sessions, setSessions] = useState(initialSessions)
  const [error, setError] = useState<string | null>(initialError)
  const [busy, setBusy] = useState(false)

  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")

  useEffect(() => {
    setMe(initialMe)
    setSessions(initialSessions)
    setError(initialError)
  }, [initialMe, initialSessions, initialError])

  async function changePassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match")
      return
    }
    setBusy(true)
    try {
      const res = await fetch("/api/auth/password/change", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.error ?? `API responded ${res.status}`)
      toast.success("Password updated")
      setCurrentPassword("")
      setNewPassword("")
      setConfirmPassword("")
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to update password"
      )
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    setBusy(true)
    try {
      await apiFetch("/api/auth/logout", { method: "POST" })
    } catch {
      // even on failure, drop the cookie client-side by heading home — the
      // middleware bounces cookieless requests through SSO to the login page
    } finally {
      setBusy(false)
      window.location.href = "/"
    }
  }

  async function revokeSession(id: string, current: boolean) {
    setBusy(true)
    try {
      const res = await fetch(`/api/auth/sessions/${id}`, { method: "DELETE" })
      if (!res.ok) throw new Error(`API responded ${res.status}`)
      toast.success(current ? "Signed out everywhere" : "Session revoked")
      if (current) {
        // middleware sends cookieless requests through SSO to the auth app
        router.push("/")
        router.refresh()
        return
      }
      setSessions((prev) => prev.filter((s) => s.id !== id))
      router.refresh()
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to revoke session"
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {error && <p className="text-sm text-destructive">{error}</p>}

      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
          <CardDescription>Your account in this workspace</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <dl className="flex flex-col gap-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Name</dt>
              <dd className="font-medium">{me?.name ?? "—"}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Email</dt>
              <dd className="font-medium">{me?.email ?? "—"}</dd>
            </div>
          </dl>
          <form
            onSubmit={changePassword}
            className="flex flex-wrap items-end gap-4 border-t pt-4"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="currentPassword">Current password</Label>
              <Input
                id="currentPassword"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-48"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="newPassword">New password</Label>
              <Input
                id="newPassword"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-48"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="confirmPassword">Confirm</Label>
              <Input
                id="confirmPassword"
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-48"
              />
            </div>
            <Button type="submit" variant="outline" disabled={busy}>
              Update password
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
          <CardDescription>
            Theme applies across all apps (press D to toggle dark)
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ThemeSelect />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>Sessions</CardTitle>
            <CardDescription>
              Devices signed in with your account
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void signOut()}
          >
            <LogOut /> Sign out
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Session</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {sessions.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <code className="font-mono text-xs">
                      {s.id.slice(0, 8)}…
                    </code>{" "}
                    {s.current && (
                      <Badge variant="secondary">this device</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDate(s.createdAt)}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatDate(s.expiresAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => revokeSession(s.id, s.current)}
                    >
                      <Trash2 /> {s.current ? "Sign out" : "Revoke"}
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
