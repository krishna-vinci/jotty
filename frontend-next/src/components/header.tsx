"use client"

import { Search, Settings } from "lucide-react"
import { Button } from "@/components/ui/button"
import { NotificationBell } from "@/components/notification-bell"
import { useCommandPalette } from "@/components/command-palette"
import { SidebarTrigger } from "@/components/ui/sidebar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect } from "react"
import { toast } from "sonner"
import { clearOfflineData } from "@/lib/offline-queue"
import { syncServiceWorkerUser } from "@/lib/sw-register"
import { cleanupWebPushOnLogout, reconcileWebPushAccount } from "@/lib/web-push"

interface HeaderProps {
  userInitial: string
  username: string
}

export function Header({ userInitial, username }: HeaderProps) {
  const router = useRouter()
  const palette = useCommandPalette()

  useEffect(() => {
    void syncServiceWorkerUser(username)
  }, [username])

  useEffect(() => {
    void reconcileWebPushAccount(username).catch(() => undefined)

    const recover = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        void reconcileWebPushAccount(username, true).catch(() => undefined)
      }
    }
    const interval = window.setInterval(recover, 60_000)
    document.addEventListener("visibilitychange", recover)
    window.addEventListener("online", recover)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener("visibilitychange", recover)
      window.removeEventListener("online", recover)
    }
  }, [username])

  const handleLogout = async () => {
    await cleanupWebPushOnLogout()
    try {
      const response = await fetch("/api/v1/auth/browser/logout", { method: "POST" })
      if (!response.ok) throw new Error("Logout failed")
      await clearOfflineData()
      router.replace("/login")
      router.refresh()
    } catch {
      toast.error("Could not sign out. Check your connection and try again.")
    }
  }

  return (
    <header className="flex h-14 shrink-0 items-center gap-4 border-b bg-background px-4 w-full z-50">
      <SidebarTrigger className="md:flex" />
      <Link
        href="/overview"
        aria-label="Jotty - go to overview"
        className="flex items-center gap-2 font-semibold text-lg text-primary mr-2 flex-shrink-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="h-6 w-6 rounded-sm bg-primary text-primary-foreground flex items-center justify-center">
          <span className="text-xs font-bold">J</span>
        </div>
        <span className="hidden sm:inline-block">Jotty</span>
      </Link>

      <div className="ml-auto flex items-center gap-2 sm:gap-4">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Search (Ctrl+K)"
          onClick={() => palette.setOpen(true)}
          className="text-muted-foreground hover:text-foreground rounded-full"
        >
          <Search className="h-5 w-5" />
        </Button>
        <NotificationBell />

        <DropdownMenu>
          <DropdownMenuTrigger
            id="profile-menu-trigger"
            render={
              <Button variant="ghost" className="ml-2 h-auto rounded-full py-1 pl-1 pr-3 transition-colors hover:bg-muted/50" />
            }
          >
            <span className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-900 font-semibold text-sm">
                {userInitial}
              </div>
              <span className="text-sm font-medium hidden sm:inline-block">{username}</span>
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem className="cursor-pointer" onClick={() => router.push('/settings/general')}>
              <Settings className="mr-2 h-4 w-4" /> Settings
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive cursor-pointer">
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}
