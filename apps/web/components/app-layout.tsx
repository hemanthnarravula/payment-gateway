"use client"

import {
  LayoutDashboard,
  LifeBuoy,
  Receipt,
  Settings,
  ShoppingCart,
  Tag,
  Users,
} from "lucide-react"
import { usePathname } from "next/navigation"

import {
  SidebarLayout,
  type NavItem,
} from "@/components/dashboardblocks/app-shell"

const NAV: NavItem[] = [
  { href: "/", icon: <LayoutDashboard />, title: "Overview" },
  { href: "/orders", icon: <ShoppingCart />, title: "Orders", badge: 12 },
  { href: "/transactions", icon: <Receipt />, title: "Transactions" },
  { href: "/customers", icon: <Users />, title: "Customers" },
  { href: "/discounts", icon: <Tag />, title: "Discounts", badge: "New" },
  { href: "/settings", icon: <Settings />, title: "Settings" },
  { href: "/help", icon: <LifeBuoy />, title: "Help" },
]

export function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const title = NAV.find((item) => item.href === pathname)?.title ?? "Overview"

  return (
    <SidebarLayout
      brand={<span className="text-sm font-semibold">Acme Inc</span>}
      pathname={pathname}
      nav={NAV}
      bar={<h1 className="text-sm font-medium">{title}</h1>}
    >
      <div className="mx-auto w-full max-w-4xl p-6 lg:p-8">
        {children}
      </div>
    </SidebarLayout>
  )
}
