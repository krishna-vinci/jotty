"use client"

import { useEffect, useMemo, useState } from "react"
import { usePathname } from "next/navigation"
import Link from "next/link"
import {
  Inbox,
  CalendarDays,
  CalendarClock,
  Hash,
  List,
  MessageSquare,
  Star,
  Sun,
  Moon,
  Settings,
  Filter as FilterIcon,
  Plus,
} from "lucide-react"
import { useTheme } from "next-themes"

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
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
import { ProjectMenu } from "@/components/project-menu"
import { fetchApiClient } from "@/lib/api-client"
import { FILTERS_CHANGED_EVENT, PROJECTS_CHANGED_EVENT } from "@/lib/app-events"
import { cn } from "@/lib/utils"
import type { Project, SavedFilter } from "@/lib/types"

// Define navigation items
const navMain = [
  { title: "Overview", url: "/overview", icon: CalendarDays },
  { title: "Upcoming", url: "/upcoming", icon: CalendarClock },
  { title: "Projects", url: "/projects", icon: List },
  { title: "Favorites", url: "/projects/favorites", icon: Star },
  { title: "Assistant", url: "/chat", icon: MessageSquare },
]

export function AppSidebar() {
  const pathname = usePathname()
  const { setTheme } = useTheme()
  const [projects, setProjects] = useState<Project[]>([])
  const [filters, setFilters] = useState<SavedFilter[]>([])
  const [showArchived, setShowArchived] = useState(false)

  useEffect(() => {
    const loadProjects = async () => {
      try {
        const response = await fetchApiClient("/v1/projects?include_archived=true")
        if (response.ok) {
          setProjects((await response.json()) as Project[])
        }
      } catch {
        // keep the previous list when the refresh fails
      }
    }

    const loadFilters = async () => {
      try {
        const response = await fetchApiClient("/v1/filters")
        if (response.ok) {
          setFilters((await response.json()) as SavedFilter[])
        }
      } catch {
        // keep the previous list when the refresh fails
      }
    }

    void loadProjects()
    void loadFilters()
    const onProjects = () => void loadProjects()
    const onFilters = () => void loadFilters()
    window.addEventListener(PROJECTS_CHANGED_EVENT, onProjects)
    window.addEventListener(FILTERS_CHANGED_EVENT, onFilters)
    return () => {
      window.removeEventListener(PROJECTS_CHANGED_EVENT, onProjects)
      window.removeEventListener(FILTERS_CHANGED_EVENT, onFilters)
    }
  }, [])

  const archivedCount = projects.filter((project) => project.archived_at).length

  const orderedProjects = useMemo(
    () =>
      projects
        .filter((project) => showArchived || !project.archived_at)
        .sort((a, b) => {
          if (!!a.archived_at !== !!b.archived_at) return a.archived_at ? 1 : -1
          if (a.is_favorite && !b.is_favorite) return -1
          if (!a.is_favorite && b.is_favorite) return 1
          return a.name.localeCompare(b.name)
        }),
    [projects, showArchived]
  )

  const handleProjectUpdated = (updated: Project) => {
    setProjects((current) => current.map((project) => (project.id === updated.id ? updated : project)))
  }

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
              {orderedProjects.map((project) => {
                const archived = !!project.archived_at
                return (
                  <SidebarMenuItem key={project.id}>
                    <SidebarMenuButton
                      isActive={pathname === `/projects/${project.id}`}
                      className={cn(archived && "text-muted-foreground")}
                      render={
                        <Link href={`/projects/${project.id}`}>
                          {project.color ? (
                            <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: project.color }} />
                            </span>
                          ) : project.name === "Inbox" ? (
                            <Inbox className="h-4 w-4" />
                          ) : (
                            <Hash className="h-4 w-4" />
                          )}
                          <span>{project.name}</span>
                        </Link>
                      }
                    />
                    <ProjectMenu
                      project={project}
                      onUpdated={handleProjectUpdated}
                      trigger={<SidebarMenuAction showOnHover />}
                    />
                  </SidebarMenuItem>
                )
              })}
              {archivedCount > 0 ? (
                <SidebarMenuItem>
                  <SidebarMenuButton
                    size="sm"
                    aria-pressed={showArchived}
                    onClick={() => setShowArchived((value) => !value)}
                    className="text-xs text-muted-foreground"
                  >
                    <span>{showArchived ? "Hide archived" : `Show archived (${archivedCount})`}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ) : null}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>Filters</SidebarGroupLabel>
          <SidebarGroupAction render={<Link href="/filters/new" aria-label="New saved filter" />}>
            <Plus />
          </SidebarGroupAction>
          <SidebarGroupContent>
            <SidebarMenu>
              {filters.map((filter) => (
                <SidebarMenuItem key={filter.id}>
                  <SidebarMenuButton
                    isActive={pathname === `/filters/${filter.id}`}
                    render={
                      <Link href={`/filters/${filter.id}`}>
                        <FilterIcon className="h-4 w-4" />
                        <span>{filter.title}</span>
                      </Link>
                    }
                  />
                </SidebarMenuItem>
              ))}
              {filters.length === 0 ? (
                <SidebarMenuItem>
                  <p className="px-2 py-1 text-xs text-muted-foreground">No saved filters yet</p>
                </SidebarMenuItem>
              ) : null}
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
