"use client"

import {
  Building2,
  LayoutDashboard,
  Link2,
  Receipt,
  Settings,
  Users,
  Webhook,
} from "lucide-react"
import { useTheme } from "next-themes"
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@workspace/ui/components/command"

const PAGES = [
  { href: "/", title: "Overview", icon: <LayoutDashboard /> },
  { href: "/transactions", title: "Transactions", icon: <Receipt /> },
  { href: "/links", title: "Payment links", icon: <Link2 /> },
  { href: "/customers", title: "Customers", icon: <Users /> },
  { href: "/webhooks", title: "Webhooks", icon: <Webhook /> },
  { href: "/organizations", title: "Organizations", icon: <Building2 /> },
  { href: "/settings", title: "Settings", icon: <Settings /> },
]

export function CommandMenu() {
  const router = useRouter()
  const { setTheme, theme } = useTheme()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const go = (href: string) => {
    setOpen(false)
    router.push(href)
  }

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder="Go to page or run action…" />
      <CommandList>
        <CommandEmpty>No results.</CommandEmpty>
        <CommandGroup heading="Pages">
          {PAGES.map((p) => (
            <CommandItem
              key={p.href}
              value={p.title}
              onSelect={() => go(p.href)}
            >
              {p.icon}
              <span>{p.title}</span>
              <CommandShortcut>
                {p.href === "/" ? "G H" : p.href}
              </CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Actions">
          <CommandItem value="new payment link" onSelect={() => go("/links")}>
            <Link2 />
            <span>New payment link</span>
            <CommandShortcut>/links</CommandShortcut>
          </CommandItem>
          <CommandItem
            value="new transaction"
            onSelect={() => go("/transactions")}
          >
            <Receipt />
            <span>New transaction</span>
            <CommandShortcut>/transactions</CommandShortcut>
          </CommandItem>
          <CommandItem
            value="toggle theme"
            onSelect={() => {
              setOpen(false)
              setTheme(theme === "dark" ? "light" : "dark")
            }}
          >
            <Settings />
            <span>Toggle theme</span>
            <CommandShortcut>D</CommandShortcut>
          </CommandItem>
          <CommandItem
            value="open documentation"
            onSelect={() => {
              setOpen(false)
              window.open("http://localhost:3004/docs", "_blank")
            }}
          >
            <span>Open documentation</span>
            <CommandShortcut>:3004</CommandShortcut>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
