import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar"
import { AppSidebar } from "@/components/app-sidebar"
import { CommandPaletteProvider } from "@/components/command-palette"
import { DashboardTopNav } from "@/components/dashboard-top-nav"
import { Header } from "@/components/header"
import { OfflineBanner } from "@/components/offline-banner"
import { ServiceWorkerRegister } from "@/components/service-worker-register"
import { UserPreferencesProvider } from "@/components/user-preferences-provider"
import { fetchApiServer } from "@/lib/api-server"
import { redirect } from "next/navigation"

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  let userInitial = "U"
  let username = "User"
  let timezone = "UTC"

  const meResponse = await fetchApiServer("/v1/auth/me", { cache: "no-store" })

  if (meResponse.status === 401 || meResponse.status === 403) redirect("/login")

  if (meResponse.ok) {
    const me = await meResponse.json()
    username = me.username || "User"
    userInitial = username.charAt(0).toUpperCase()
    timezone = me.timezone || "UTC"
  }

  return (
    <UserPreferencesProvider initialTimezone={timezone}>
      <CommandPaletteProvider>
      <SidebarProvider>
        <div className="flex h-screen w-full flex-col overflow-hidden">
          <Header userInitial={userInitial} username={username} />
          <div className="flex flex-1 overflow-hidden relative">
            <AppSidebar />
            <SidebarInset className="flex-1 overflow-y-auto overflow-x-hidden">
              <DashboardTopNav />
              <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 sm:p-6 md:p-8">
                {children}
              </div>
            </SidebarInset>
          </div>
        </div>
        <OfflineBanner />
        <ServiceWorkerRegister />
      </SidebarProvider>
      </CommandPaletteProvider>
    </UserPreferencesProvider>
  )
}
