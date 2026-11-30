import { Geist, Geist_Mono, Inter } from "next/font/google"
import { cookies } from "next/headers"

import "@workspace/ui/globals.css"
import { AppLayout } from "@/components/app-layout"
import {
  getMe,
  getOrganizations,
  getPspConnections,
  type Me,
  type OrgWithRole,
} from "@/lib/api"
import { Toaster } from "@workspace/ui/components/sonner"
import { ThemeProvider } from "@workspace/ui/components/theme-provider"
import { cn } from "@workspace/ui/lib/utils"

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" })

const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
})

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const cookieStore = await cookies()
  const activeOrgId = cookieStore.get("active_org")?.value ?? null
  const hasSession = Boolean(cookieStore.get("session")?.value)
  let orgs: OrgWithRole[] = []
  let testMode = false
  let me: Me | null = null
  try {
    orgs = await getOrganizations()
    me = await getMe().catch(() => null)
    if (activeOrgId) {
      const psp = await getPspConnections(activeOrgId).catch(() => [])
      testMode = psp.some((p) => p.isDefault && p.mode === "test")
    }
  } catch {
    orgs = []
  }
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(
        "antialiased",
        fontMono.variable,
        "font-sans",
        geist.variable
      )}
    >
      <body className="bg-background text-foreground">
        <ThemeProvider>
          {hasSession ? (
            <AppLayout
              orgs={orgs}
              activeOrgId={activeOrgId}
              testMode={testMode}
              me={me}
            >
              {children}
            </AppLayout>
          ) : (
            children
          )}
          <Toaster richColors position="bottom-right" />
        </ThemeProvider>
      </body>
    </html>
  )
}
