"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react"
import { usePathname, useRouter } from "next/navigation"
import {
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Circle,
  Columns3,
  GanttChartSquare,
  Hash,
  List,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Star,
  Table2,
  Tag,
  Trash2,
  type LucideIcon,
} from "lucide-react"

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { fetchApiClient } from "@/lib/api-client"
import { cn } from "@/lib/utils"
import type { Project, SearchResults } from "@/lib/types"

interface CommandPaletteContextValue {
  open: boolean
  setOpen: (open: boolean) => void
  toggle: () => void
}

const CommandPaletteContext = createContext<CommandPaletteContextValue | null>(null)

export function useCommandPalette() {
  const context = useContext(CommandPaletteContext)
  if (!context) throw new Error("useCommandPalette must be used inside CommandPaletteProvider")
  return context
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  if (target.closest("[data-command-palette]")) return false
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
}

export function CommandPaletteProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const toggle = useCallback(() => setOpen((value) => !value), [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (isTypingTarget(event.target)) return
      event.preventDefault()
      setOpen((value) => !value)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const value = useMemo(() => ({ open, setOpen, toggle }), [open, toggle])

  return (
    <CommandPaletteContext.Provider value={value}>
      {children}
      <CommandPalette open={open} onOpenChange={setOpen} />
    </CommandPaletteContext.Provider>
  )
}

interface PaletteItem {
  id: string
  label: string
  detail?: string
  icon?: LucideIcon
  color?: string | null
  done?: boolean
  onSelect: () => void
}

interface PaletteSection {
  title: string
  items: PaletteItem[]
}

const VIEW_ACTIONS: { id: string; label: string; icon: LucideIcon }[] = [
  { id: "list", label: "Switch to List view", icon: List },
  { id: "table", label: "Switch to Table view", icon: Table2 },
  { id: "gantt", label: "Switch to Gantt view", icon: GanttChartSquare },
  { id: "kanban", label: "Switch to Kanban view", icon: Columns3 },
]

function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const pathname = usePathname()
  const [query, setQuery] = useState("")
  const [debounced, setDebounced] = useState("")
  const [results, setResults] = useState<SearchResults | null>(null)
  const [allProjects, setAllProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)

  const trimmed = debounced.trim()

  useEffect(() => {
    if (!open) {
      setQuery("")
      setDebounced("")
      setResults(null)
      setError(null)
      setLoading(false)
      setActiveIndex(0)
    }
  }, [open])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query), 200)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const load = async () => {
      try {
        const response = await fetchApiClient("/v1/projects", { signal: controller.signal })
        if (response.ok) {
          const projects = (await response.json()) as Project[]
          setAllProjects(projects)
        }
      } catch {
        // recent projects are optional
      }
    }
    void load()
    return () => controller.abort()
  }, [open])

  useEffect(() => {
    if (!open || !trimmed) {
      setResults(null)
      setError(null)
      setLoading(false)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    const run = async () => {
      try {
        const response = await fetchApiClient(`/v1/search?q=${encodeURIComponent(trimmed)}&limit=8`, {
          signal: controller.signal,
        })
        if (!response.ok) throw new Error("Search failed")
        setResults((await response.json()) as SearchResults)
        setLoading(false)
      } catch (searchError) {
        if (controller.signal.aborted) return
        setResults(null)
        setError(searchError instanceof Error ? searchError.message : "Search failed")
        setLoading(false)
      }
    }
    void run()
    return () => controller.abort()
  }, [open, trimmed])

  const go = useCallback(
    (href: string) => {
      onOpenChange(false)
      router.push(href)
    },
    [onOpenChange, router]
  )

  const recentProjects = useMemo(() => [...allProjects].sort((a, b) => b.id - a.id).slice(0, 5), [allProjects])

  const sections = useMemo<PaletteSection[]>(() => {
    const projectMatch = pathname.match(/^\/projects\/(\d+)(?:\/|$)/)
    const onProjectPage = !!projectMatch

    const newTask = () => {
      onOpenChange(false)
      window.setTimeout(() => {
        const input = document.querySelector<HTMLInputElement>("[data-task-input]")
        if (input) input.focus()
        else router.push("/overview?new=1")
      }, 150)
    }

    const actions: PaletteItem[] = [
      { id: "action-new-task", label: "New task", icon: Plus, onSelect: newTask },
      { id: "action-assistant", label: "Ask assistant", icon: MessageSquare, onSelect: () => go("/chat") },
      { id: "action-overview", label: "Go to Overview", icon: CalendarDays, onSelect: () => go("/overview") },
      { id: "action-upcoming", label: "Go to Upcoming", icon: CalendarClock, onSelect: () => go("/upcoming") },
      { id: "action-favorites", label: "Go to Favorites", icon: Star, onSelect: () => go("/projects/favorites") },
      { id: "action-trash", label: "Go to Trash", icon: Trash2, onSelect: () => go("/settings/trash") },
      { id: "action-settings", label: "Go to Settings", icon: Settings, onSelect: () => go("/settings/general") },
    ]
    if (onProjectPage) {
      for (const view of VIEW_ACTIONS) {
        actions.push({
          id: `action-view-${view.id}`,
          label: view.label,
          icon: view.icon,
          onSelect: () => {
            onOpenChange(false)
            const params = new URLSearchParams(window.location.search)
            params.set("view", view.id)
            router.replace(`${pathname}?${params.toString()}`, { scroll: false })
          },
        })
      }
    }

    if (!trimmed) {
      const sectionList: PaletteSection[] = [{ title: "Actions", items: actions }]
      if (recentProjects.length > 0) {
        sectionList.push({
          title: "Recent projects",
          items: recentProjects.map((project) => ({
            id: `project-${project.id}`,
            label: project.name,
            color: project.color,
            icon: Hash,
            onSelect: () => go(`/projects/${project.id}`),
          })),
        })
      }
      return sectionList
    }

    const needle = trimmed.toLowerCase()
    const projectNames = new Map<number, string>()
    for (const project of allProjects) projectNames.set(project.id, project.name)
    for (const project of results?.projects ?? []) projectNames.set(project.id, project.name)

    const sectionList: PaletteSection[] = []
    if (results?.tasks.length) {
      sectionList.push({
        title: "Tasks",
        items: results.tasks.map((task) => ({
          id: `task-${task.id}`,
          label: task.content,
          detail: task.project_id !== null ? projectNames.get(task.project_id) : undefined,
          done: task.status === "completed",
          onSelect: () => go(`/tasks/${task.id}`),
        })),
      })
    }
    if (results?.projects.length) {
      sectionList.push({
        title: "Projects",
        items: results.projects.map((project) => ({
          id: `project-${project.id}`,
          label: project.name,
          color: project.color,
          icon: Hash,
          onSelect: () => go(`/projects/${project.id}`),
        })),
      })
    }
    if (results?.labels.length) {
      sectionList.push({
        title: "Labels",
        items: results.labels.map((label) => ({
          id: `label-${label.id}`,
          label: label.title,
          color: label.hex_color,
          icon: Tag,
          onSelect: () => go(`/filters/new?label_ids=${label.id}`),
        })),
      })
    }
    const matchingActions = actions.filter((action) => action.label.toLowerCase().includes(needle))
    if (matchingActions.length > 0) sectionList.push({ title: "Actions", items: matchingActions })
    return sectionList
  }, [pathname, trimmed, results, allProjects, recentProjects, go, onOpenChange, router])

  const flatItems = useMemo(() => sections.flatMap((section) => section.items), [sections])

  useEffect(() => {
    setActiveIndex(0)
  }, [sections])

  const activeItem = flatItems[activeIndex]
  const activeId = activeItem ? `palette-option-${activeItem.id}` : undefined

  useEffect(() => {
    if (!activeId) return
    document.getElementById(activeId)?.scrollIntoView({ block: "nearest" })
  }, [activeId])

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault()
      if (flatItems.length > 0) setActiveIndex((index) => (index + 1) % flatItems.length)
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      if (flatItems.length > 0) setActiveIndex((index) => (index - 1 + flatItems.length) % flatItems.length)
    } else if (event.key === "Home") {
      event.preventDefault()
      setActiveIndex(0)
    } else if (event.key === "End") {
      event.preventDefault()
      setActiveIndex(Math.max(flatItems.length - 1, 0))
    } else if (event.key === "Enter") {
      event.preventDefault()
      activeItem?.onSelect()
    }
  }

  const pendingSearch = query.trim() !== "" && (loading || query !== debounced)
  const noResults = !!trimmed && !pendingSearch && !error && flatItems.length === 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        data-command-palette="true"
        className="top-[10vh] max-h-[80vh] -translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">Search tasks, projects and labels, or run an action.</DialogDescription>
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-listbox"
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            aria-label="Search tasks, projects and actions"
            placeholder="Search tasks, projects, labels or run an action"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            className="h-12 w-full min-w-0 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
          />
          {pendingSearch ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-label="Searching" /> : null}
        </div>

        <div id="palette-listbox" role="listbox" aria-label="Results" className="max-h-[60vh] overflow-y-auto p-1.5">
          {error ? (
            <p role="alert" className="px-3 py-6 text-center text-sm text-destructive">
              {error}. Try again.
            </p>
          ) : null}
          {noResults ? <p className="px-3 py-6 text-center text-sm text-muted-foreground">No results</p> : null}
          {sections.map((section) => (
            <div key={section.title} role="group" aria-labelledby={`palette-group-${section.title}`} className="pb-1">
              <div id={`palette-group-${section.title}`} className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
                {section.title}
              </div>
              {section.items.map((item) => {
                const index = flatItems.indexOf(item)
                const active = index === activeIndex
                const Icon = item.icon
                return (
                  <div
                    key={item.id}
                    id={`palette-option-${item.id}`}
                    role="option"
                    aria-selected={active}
                    onClick={item.onSelect}
                    onMouseMove={() => setActiveIndex(index)}
                    className={cn(
                      "flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-sm",
                      active && "bg-accent text-accent-foreground"
                    )}
                  >
                    {section.title === "Tasks" ? (
                      item.done ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      ) : (
                        <Circle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      )
                    ) : item.color ? (
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                        <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                      </span>
                    ) : Icon ? (
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    ) : null}
                    <span className={cn("min-w-0 flex-1 truncate", item.done && "text-muted-foreground line-through")}>{item.label}</span>
                    {item.detail ? <span className="ml-2 max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">{item.detail}</span> : null}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
