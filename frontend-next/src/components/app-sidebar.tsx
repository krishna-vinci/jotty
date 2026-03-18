"use client"

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"
import Link from "next/link"
import {
  Inbox,
  CalendarDays,
  CalendarClock,
  Hash,
  List,
  Star,
  Sun,
  Moon,
  Settings,
} from "lucide-react"
import { useTheme } from "next-themes"

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { fetchApiClient } from "@/lib/api-client"
import type { Project } from "@/lib/types"

// Define navigation items
const navMain = [
  { title: "Overview", url: "/overview", icon: CalendarDays },
  { title: "Upcoming", url: "/upcoming", icon: CalendarClock },
  { title: "Projects", url: "/projects", icon: List },
  { title: "Favorites", url: "/projects/favorites", icon: Star },
]

export function AppSidebar() {
  const pathname = usePathname()
  const { setTheme } = useTheme()
  const [projects, setProjects] = useState<Project[]>([])

  useEffect(() => {
    const loadProjects = async () => {
      const response = await fetchApiClient("/v1/projects")
      if (response.ok) {
        setProjects((await response.json()) as Project[])
      }
    }

    void loadProjects()
  }, [])

  const orderedProjects = [...projects].sort((a, b) => {
    if (a.is_favorite && !b.is_favorite) return -1
    if (!a.is_favorite && b.is_favorite) return 1
    return a.name.localeCompare(b.name)
  })

  return (
    <Sidebar className="border-r">
      <SidebarContent className="pt-4">
        <SidebarGroup>
          <SidebarGroupLabel>Workspace</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {navMain.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton
                    isActive={pathname === item.url || pathname.startsWith(`${item.url}/`)}
                    render={
                      <Link href={item.url}>
                        <item.icon className="h-4 w-4" />
                        <span>{item.title}</span>
                      </Link>
                    }
                  />
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Projects</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
               {orderedProjects.map((project) => (
                 <SidebarMenuItem key={project.id}>
                   <SidebarMenuButton isActive={pathname === `/projects/${project.id}`} render={<Link href={`/projects/${project.id}`}>{project.name === "Inbox" ? <Inbox className="h-4 w-4" /> : <Hash className="h-4 w-4" />}<span>{project.name}</span></Link>} />
                 </SidebarMenuItem>
               ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
            <SidebarMenu>
                <SidebarMenuItem>
                    <SidebarMenuButton isActive={pathname.startsWith("/settings")} render={<Link href="/settings/general"><Settings className="h-4 w-4" /><span>Settings</span></Link>} />
                </SidebarMenuItem>
            </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger
                id="theme-menu-trigger"
                render={
                  <SidebarMenuButton />
                }
              >
                <span className="flex items-center gap-2">
                  <Sun className="h-4 w-4 block dark:hidden" />
                  <Moon className="h-4 w-4 hidden dark:block" />
                  <span>Toggle Theme</span>
                </span>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start">
                <DropdownMenuItem onClick={() => setTheme("light")}>
                  Light
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setTheme("dark")}>
                  Dark
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setTheme("system")}>
                  System
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
