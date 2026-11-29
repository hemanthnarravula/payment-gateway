"use client"

import {
  Building2,
  ClipboardCheck,
  CreditCard,
  HelpCircle,
  Inbox,
  Landmark,
  LayoutDashboard,
  Link2,
  Receipt,
  Settings,
  ShieldAlert,
  Users,
  Webhook,
} from "lucide-react"
import { useTheme } from "next-themes"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"

import {
  SidebarLayout,
  SidebarUserMenu,
  type AppTheme,
  type NavItem,
} from "@/components/dashboardblocks/app-shell"

const NAV: NavItem[] = [
  { href: "/", icon: <LayoutDashboard />, title: "Overview" },
  { href: "/transactions", icon: <Receipt />, title: "Transactions" },
  { href: "/links", icon: <Link2 />, title: "Payment links" },
  { href: "/customers", icon: <Users />, title: "Customers" },
  { href: "/payment-methods", icon: <CreditCard />, title: "Payment methods" },
  { href: "/payouts", icon: <Landmark />, title: "Balance & payouts" },
  { href: "/disputes", icon: <ShieldAlert />, title: "Disputes" },
  { href: "/approvals", icon: <ClipboardCheck />, title: "Approvals" },
  { href: "/webhooks", icon: <Webhook />, title: "Webhooks" },
  { href: "/organizations", icon: <Building2 />, title: "Organizations" },
  { href: "/settings", icon: <Settings />, title: "Settings" },
  { href: "/help", icon: <HelpCircle />, title: "Help" },
  { href: "/feedback", icon: <Inbox />, title: "Feedback" },
]

import { CommandMenu } from "@/components/command-menu"
import { FeedbackFab } from "@/components/feedback-fab"
import { OrgSwitcher } from "@/components/org-switcher"
import type { Me, OrgWithRole } from "@/lib/api"
import { apiFetch } from "@/lib/client"

export function AppLayout({
  children,
  orgs,
  activeOrgId,
  testMode = false,
  me,
}: {
  children: React.ReactNode
  orgs: OrgWithRole[]
  activeOrgId: string | null
  testMode?: boolean
  me: Me | null
}) {
  const pathname = usePathname()
  const title = NAV.find((item) => item.href === pathname)?.title ?? "Overview"
  const { theme, setTheme } = useTheme()
  // next-themes resolves on the client only — gate until mounted to avoid a
  // hydration mismatch in the theme switch
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  async function signOut() {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => null)
    // middleware bounces cookieless page requests through SSO → login
    window.location.href = "/"
  }

  return (
    <SidebarLayout
      brand={<OrgSwitcher orgs={orgs} activeOrgId={activeOrgId} />}
      pathname={pathname}
      nav={NAV}
      bar={<h1 className="text-sm font-medium">{title}</h1>}
      footer={
        <SidebarUserMenu
          user={{
            name: me?.name ?? "Account",
            email: me?.email ?? "",
          }}
          links={[{ href: "/settings", icon: <Settings />, label: "Settings" }]}
          theme={
            mounted
              ? {
                  value: (theme ?? "system") as AppTheme,
                  onValueChange: (t) => setTheme(t),
                }
              : undefined
          }
          onSignOut={() => void signOut()}
        />
      }
    >
      <CommandMenu />
      <FeedbackFab orgId={activeOrgId ?? orgs[0]?.org.id ?? null} />
      {testMode && (
        <div className="border-b border-amber-500/30 bg-amber-500/15 px-4 py-1.5 text-center text-xs font-medium text-amber-700 dark:text-amber-400">
          Test mode — no real money moves. Use test card 4242 4242 4242 4242.
        </div>
      )}
      <div className="mx-auto w-full max-w-4xl p-6 lg:p-8">{children}</div>
    </SidebarLayout>
  )
}
