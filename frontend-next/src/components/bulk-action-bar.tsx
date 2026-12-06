"use client"

import { useState } from "react"
import { CalendarClock, Check, Flag, FolderInput, RotateCcw, Tag, Trash2, X } from "lucide-react"

import { useUserPreferences } from "@/components/user-preferences-provider"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select"
import { fromDateTimeLocal } from "@/lib/timezone"
import { cn } from "@/lib/utils"
import type { Label, Project } from "@/lib/types"

export type BulkAction =
  | "complete"
  | "reopen"
  | "delete"
  | "move_project"
  | "add_label"
  | "remove_label"
  | "set_priority"
  | "set_due"

interface BulkActionBarProps {
  count: number
  projects: Project[]
  labels: Label[]
  busy: boolean
  onAction: (action: BulkAction, value?: number | string | null) => void
  onClear: () => void
}

const PRIORITIES = [1, 2, 3, 4, 5]

function ActionLabel({ children }: { children: React.ReactNode }) {
  return <span className="hidden sm:inline">{children}</span>
}

export function BulkActionBar({ count, projects, labels, busy, onAction, onClear }: BulkActionBarProps) {
  const { timezone } = useUserPreferences()
  const [dueValue, setDueValue] = useState("")
  const [labelMode, setLabelMode] = useState<"add_label" | "remove_label">("add_label")

  return (
    <div
      role="toolbar"
      aria-label="Bulk actions"
      className="fixed bottom-4 left-1/2 z-40 w-[calc(100%-1.5rem)] max-w-3xl -translate-x-1/2 rounded-xl border bg-popover p-2 text-popover-foreground shadow-lg"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="order-1 px-1 text-sm font-medium" aria-live="polite">
          {count} selected
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Clear selection"
          className="order-2 ml-auto sm:order-last sm:ml-0"
          onClick={onClear}
        >
          <X className="h-4 w-4" />
          <ActionLabel>Clear</ActionLabel>
        </Button>

        <div className="order-3 flex w-full flex-wrap items-center gap-1.5 sm:w-auto sm:flex-1">
          <Button type="button" variant="outline" size="sm" aria-label="Complete" disabled={busy} onClick={() => onAction("complete")}>
            <Check className="h-4 w-4" />
            <ActionLabel>Complete</ActionLabel>
          </Button>
          <Button type="button" variant="outline" size="sm" aria-label="Reopen" disabled={busy} onClick={() => onAction("reopen")}>
            <RotateCcw className="h-4 w-4" />
            <ActionLabel>Reopen</ActionLabel>
          </Button>

          <Select
            value={null}
            disabled={busy}
            onValueChange={(value) => {
              if (value !== null && value !== undefined) onAction("move_project", Number(value))
            }}
          >
            <SelectTrigger size="sm" aria-label="Move to project" className="h-8 gap-1.5 px-2.5">
              <FolderInput className="h-4 w-4" />
              <ActionLabel>Move to project</ActionLabel>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} align="start" className="min-w-48">
              {projects.map((project) => (
                <SelectItem key={project.id} value={String(project.id)}>
                  {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Popover>
            <PopoverTrigger
              render={<Button type="button" variant="outline" size="sm" aria-label="Label" disabled={busy} />}
            >
              <Tag className="h-4 w-4" />
              <ActionLabel>Label</ActionLabel>
            </PopoverTrigger>
            <PopoverContent side="top" align="start" className="w-64">
              <div className="flex gap-1" role="group" aria-label="Label action">
                {(["add_label", "remove_label"] as const).map((mode) => (
                  <Button
                    key={mode}
                    type="button"
                    size="sm"
                    variant={labelMode === mode ? "default" : "outline"}
                    aria-pressed={labelMode === mode}
                    className="flex-1"
                    onClick={() => setLabelMode(mode)}
                  >
                    {mode === "add_label" ? "Add" : "Remove"}
                  </Button>
                ))}
              </div>
              <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
                {labels.length === 0 ? <p className="px-1 py-2 text-muted-foreground">No labels yet</p> : null}
                {labels.map((label) => (
                  <button
                    key={label.id}
                    type="button"
                    onClick={() => onAction(labelMode, label.id)}
                    className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full border"
                      style={{ backgroundColor: label.hex_color ?? undefined }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{label.title}</span>
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>

          <Popover>
            <PopoverTrigger
              render={<Button type="button" variant="outline" size="sm" aria-label="Priority" disabled={busy} />}
            >
              <Flag className="h-4 w-4" />
              <ActionLabel>Priority</ActionLabel>
            </PopoverTrigger>
            <PopoverContent side="top" align="start" className="w-48">
              <div className="flex flex-wrap gap-1">
                {PRIORITIES.map((priority) => (
                  <Button
                    key={priority}
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`Priority ${priority}`}
                    onClick={() => onAction("set_priority", priority)}
                  >
                    {priority}
                  </Button>
                ))}
                <Button type="button" size="sm" variant="ghost" onClick={() => onAction("set_priority", null)}>
                  None
                </Button>
              </div>
            </PopoverContent>
          </Popover>

          <Popover>
            <PopoverTrigger
              render={<Button type="button" variant="outline" size="sm" aria-label="Due date" disabled={busy} />}
            >
              <CalendarClock className="h-4 w-4" />
              <ActionLabel>Due</ActionLabel>
            </PopoverTrigger>
            <PopoverContent side="top" align="start" className="w-64">
              <Input
                type="datetime-local"
                aria-label="Due date and time"
                value={dueValue}
                onChange={(event) => setDueValue(event.target.value)}
              />
              <div className="flex gap-1">
                <Button
                  type="button"
                  size="sm"
                  disabled={!dueValue}
                  className="flex-1"
                  onClick={() => {
                    const iso = fromDateTimeLocal(dueValue, timezone)
                    if (iso) onAction("set_due", iso)
                  }}
                >
                  Set due
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => onAction("set_due", null)}>
                  Clear due
                </Button>
              </div>
            </PopoverContent>
          </Popover>

          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Delete"
            disabled={busy}
            className={cn("text-destructive hover:text-destructive")}
            onClick={() => onAction("delete")}
          >
            <Trash2 className="h-4 w-4" />
            <ActionLabel>Delete</ActionLabel>
          </Button>
        </div>
      </div>
    </div>
  )
}
