"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Filter, Search } from "lucide-react"
import { toast } from "sonner"

import { LabelBadge } from "@/components/label-badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { createSavedFilter } from "@/lib/saved-filters"
import { cn } from "@/lib/utils"
import type { Label, Task } from "@/lib/types"

export interface TaskFilters {
  search: string
  showDone: boolean
  priority: number | null
  labelIds: number[]
}

export const DEFAULT_TASK_FILTERS: TaskFilters = {
  search: "",
  showDone: false,
  priority: null,
  labelIds: [],
}

export function countActiveFilters(filters: TaskFilters) {
  let count = 0
  if (filters.search.trim()) count += 1
  if (filters.showDone !== DEFAULT_TASK_FILTERS.showDone) count += 1
  if (filters.priority !== null) count += 1
  if (filters.labelIds.length > 0) count += 1
  return count
}

export function applyTaskFilters(tasks: Task[], filters: TaskFilters): Task[] {
  const query = filters.search.trim().toLowerCase()
  return tasks.filter((task) => {
    if (!filters.showDone && task.status === "completed") return false
    if (filters.priority !== null && task.priority !== filters.priority) return false
    if (filters.labelIds.length > 0 && !task.labels?.some((label) => filters.labelIds.includes(label.id))) return false
    if (query && !task.content.toLowerCase().includes(query)) return false
    return true
  })
}

export function FiltersPopover({
  filters,
  onChange,
  tasks,
  projectId,
}: {
  filters: TaskFilters
  onChange: (filters: TaskFilters) => void
  tasks: Task[]
  projectId?: number
}) {
  const router = useRouter()
  const activeCount = countActiveFilters(filters)
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [title, setTitle] = useState("")
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const closeSave = () => {
    setSaveOpen(false)
    setSaveError(null)
  }

  const saveFilter = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed) return
    setSaving(true)
    setSaveError(null)
    try {
      const saved = await createSavedFilter(trimmed, {
        search: filters.search.trim(),
        show_done: filters.showDone,
        priority: filters.priority,
        label_ids: filters.labelIds,
        project_ids: projectId !== undefined ? [projectId] : [],
        due_from: null,
        due_to: null,
      })
      closeSave()
      setTitle("")
      toast.success(`Saved filter ${saved.title}`, {
        action: { label: "Open", onClick: () => router.push(`/filters/${saved.id}`) },
      })
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not save the filter")
    } finally {
      setSaving(false)
    }
  }

  const availableLabels = useMemo(() => {
    const map = new Map<number, Label>()
    for (const task of tasks) {
      for (const label of task.labels ?? []) map.set(label.id, label)
    }
    return [...map.values()].sort((a, b) => a.title.localeCompare(b.title))
  }, [tasks])

  const toggleLabel = (id: number) => {
    onChange({
      ...filters,
      labelIds: filters.labelIds.includes(id) ? filters.labelIds.filter((value) => value !== id) : [...filters.labelIds, id],
    })
  }

  return (
    <>
    <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
      <PopoverTrigger render={<Button type="button" variant="outline" size="sm" className="gap-2" />}>
        <Filter className="h-4 w-4" />
        Filters
        {activeCount > 0 ? (
          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">
            {activeCount}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-4 p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={filters.search}
            onChange={(event) => onChange({ ...filters, search: event.target.value })}
            placeholder="Search tasks"
            aria-label="Search tasks"
            className="pl-8"
          />
        </div>

        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={filters.showDone}
            onCheckedChange={(checked) => onChange({ ...filters, showDone: !!checked })}
            aria-label="Show completed tasks"
          />
          Show completed tasks
        </label>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Priority</p>
          <div className="flex flex-wrap gap-1">
            {[null, 1, 2, 3, 4, 5].map((value) => {
              const active = filters.priority === value
              return (
                <Button
                  key={value ?? "any"}
                  type="button"
                  size="sm"
                  variant={active ? "default" : "outline"}
                  aria-pressed={active}
                  onClick={() => onChange({ ...filters, priority: value })}
                  className="h-7 px-2.5"
                >
                  {value ?? "Any"}
                </Button>
              )
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Labels</p>
          {availableLabels.length === 0 ? (
            <p className="text-xs text-muted-foreground">No labels in this project.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {availableLabels.map((label) => {
                const active = filters.labelIds.includes(label.id)
                return (
                  <button
                    key={label.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleLabel(label.id)}
                    className={cn(
                      "rounded-full outline-none ring-offset-2 ring-offset-popover transition-opacity focus-visible:ring-2 focus-visible:ring-ring",
                      active ? "ring-2 ring-primary" : "opacity-60 hover:opacity-100"
                    )}
                  >
                    <LabelBadge label={label} />
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          {activeCount > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setPopoverOpen(false)
                setSaveOpen(true)
              }}
            >
              Save as filter
            </Button>
          ) : (
            <span />
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={activeCount === 0}
            onClick={() => onChange(DEFAULT_TASK_FILTERS)}
          >
            Reset
          </Button>
        </div>
      </PopoverContent>
    </Popover>

    <Dialog open={saveOpen} onOpenChange={(open) => (open ? setSaveOpen(true) : closeSave())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save as filter</DialogTitle>
          <DialogDescription>Keep these filters as a saved view in the sidebar.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void saveFilter(event)} className="space-y-4">
          <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Filter title" aria-label="Filter title" autoFocus />
          {saveError ? <p role="alert" className="text-sm text-destructive">{saveError}</p> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={closeSave}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !title.trim()}>
              {saving ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    </>
  )
}
