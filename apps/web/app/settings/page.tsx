import { PageHeader } from "@/components/page-header"
import { SettingsClient } from "@/components/settings-client"
import { getMe, getSessions, type Me, type SessionInfo } from "@/lib/api"

export const dynamic = "force-dynamic"

export default async function SettingsPage() {
  let me: Me | null = null
  let sessions: SessionInfo[] = []
  let error: string | null = null
  try {
    ;[me, sessions] = await Promise.all([getMe(), getSessions()])
  } catch (err) {
    error = err instanceof Error ? err.message : "Failed to load settings"
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Settings"
        description="Your profile, active sessions, and appearance."
      />
      <SettingsClient
        initialMe={me}
        initialSessions={sessions}
        initialError={error}
      />
    </div>
  )
}
