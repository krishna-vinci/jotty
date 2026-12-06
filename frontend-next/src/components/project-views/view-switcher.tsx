"use client"

import { useRef } from "react"
import { Columns3, GanttChartSquare, List, Table2, type LucideIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import type { ProjectViewId } from "./types"

const VIEW_OPTIONS: { id: ProjectViewId; label: string; icon: LucideIcon }[] = [
  { id: "list", label: "List", icon: List },
  { id: "table", label: "Table", icon: Table2 },
  { id: "gantt", label: "Gantt", icon: GanttChartSquare },
  { id: "kanban", label: "Kanban", icon: Columns3 },
]

export function ViewSwitcher({
  value,
  onChange,
  views,
}: {
  value: ProjectViewId
  onChange: (view: ProjectViewId) => void
  views?: ProjectViewId[]
}) {
  const options = views ? VIEW_OPTIONS.filter((option) => views.includes(option.id)) : VIEW_OPTIONS
  const refs = useRef<Record<string, HTMLButtonElement | null>>({})

  const handleKeyDown = (event: React.KeyboardEvent, index: number) => {
    let next = index
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % options.length
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index - 1 + options.length) % options.length
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = options.length - 1
    else return

    event.preventDefault()
    const target = options[next]
    onChange(target.id)
    refs.current[target.id]?.focus()
  }

  return (
    <div role="tablist" aria-label="Project view" className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5">
      {options.map((option, index) => {
        const active = option.id === value
        const Icon = option.icon
        return (
          <button
            key={option.id}
            ref={(node) => {
              refs.current[option.id] = node
            }}
            type="button"
            role="tab"
            id={`project-view-tab-${option.id}`}
            aria-selected={active}
            aria-label={option.label}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(option.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Icon className="h-4 w-4" />
            <span className="hidden sm:inline">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
