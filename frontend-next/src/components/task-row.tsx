"use client"

import Link from "next/link"

import { useRef } from "react"

import { cn } from "@/lib/utils"
import { Checkbox } from "@/components/ui/checkbox"
import { LabelBadge } from "@/components/label-badge"
import { BlockedBadge, SubtaskChip } from "@/components/task-badges"
import { useUserPreferences } from "@/components/user-preferences-provider"
import { formatDateInTimeZone } from "@/lib/timezone"
import type { Label } from "@/lib/types"
import { PenSquare, Repeat, Star } from "lucide-react"

interface TaskRowProps {
  taskId: number
  title: string
  projectName: string | null
  isFavorite: boolean
  dueDateStr: string | null
  isRecurring: boolean
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  onFavorite?: (favorite: boolean) => void
  onClick?: () => void
  labels?: Label[]
  projectColor?: string
  subtaskCount?: number
  subtaskDoneCount?: number
  blockedByCount?: number
  /** Title of the parent task, shown as a small hint on top-level subtasks. */
  subtaskOf?: string
  editHref?: string
  selection?: {
    selected: boolean
    anySelected: boolean
    onSelect: (shiftKey: boolean) => void
  }
}

export function TaskRow({
  taskId,
  title,
  projectName,
  isFavorite,
  checked,
  onCheckedChange,
  onFavorite,
  onClick,
  dueDateStr,
  isRecurring,
  labels,
  editHref,
  selection,
  subtaskCount = 0,
  subtaskDoneCount = 0,
  blockedByCount = 0,
  subtaskOf,
}: TaskRowProps) {
  const { timezone } = useUserPreferences()
  const isCompleted = checked
  const dueLabel = formatDateInTimeZone(dueDateStr, timezone)
  const shiftRef = useRef(false)

  return (
    <div
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault()
                onClick()
              }
            }
          : undefined
      }
      className={cn(
        "group flex items-center gap-3 px-3.5 py-2.5 rounded-lg transition-all duration-150 relative w-full",
        onClick ? "cursor-pointer" : "cursor-default",
        isCompleted ? "opacity-50" : "opacity-100",
        selection?.selected && "bg-accent/60",
        "hover:bg-accent/80 hover:shadow-[0_1px_8px_rgba(0,0,0,0.08)] hover:z-10 z-0 bg-transparent shadow-none"
      )}
    >
      <div className="flex w-full items-center gap-3">
        {selection ? (
          <div
            className={cn(
              "shrink-0 flex items-center justify-center transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100",
              selection.anySelected || selection.selected ? "opacity-100" : "opacity-0"
            )}
            onClickCapture={(e) => {
              shiftRef.current = e.shiftKey
            }}
            onClick={(e) => e.stopPropagation()}
            role="presentation"
          >
            <Checkbox
              checked={selection.selected}
              onCheckedChange={() => selection.onSelect(shiftRef.current)}
              aria-label="Select task"
            />
          </div>
        ) : null}

        {/* Checkbox */}
        <div
          className="shrink-0 flex items-center justify-center"
          onClick={(e) => e.stopPropagation()}
          role="presentation"
        >
          <Checkbox
            id={`task-${taskId}-toggle`}
            checked={isCompleted}
            onCheckedChange={(v) => onCheckedChange(!!v)}
            aria-label="Mark done"
          />
        </div>

        {/* Project badge: only when the caller supplies a name (never on a project page). */}
        {projectName ? (
          <span
            className={cn(
              "shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-md border",
              isCompleted
                ? "border-amber-500/20 text-amber-600/50 bg-amber-500/10"
                : "border-amber-500/40 text-amber-700 dark:text-amber-500 bg-amber-500/15"
            )}
          >
            {projectName}
          </span>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span
              className={cn(
                "min-w-0 flex-1 text-[13.5px] font-medium leading-relaxed truncate",
                isCompleted ? "text-muted-foreground line-through" : "text-card-foreground"
              )}
            >
              {title}
            </span>
            <SubtaskChip done={subtaskDoneCount} total={subtaskCount} />
            <BlockedBadge count={blockedByCount} />
            {labels?.length ? (
              <div className="flex shrink-0 flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                {labels.map((label) => <LabelBadge key={label.id} label={label} className="rounded-sm px-1.5 py-0.5 text-[11px]" />)}
              </div>
            ) : null}
          </div>
          {subtaskOf ? <span className="truncate text-[11px] text-muted-foreground">subtask of {subtaskOf}</span> : null}
          {dueLabel || isRecurring ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              {dueLabel ? <span className="rounded-sm bg-emerald-500/10 px-1.5 py-0.5">Due {dueLabel}</span> : null}
              {isRecurring ? (
                <span className="inline-flex items-center gap-1 rounded-sm bg-violet-500/10 px-1.5 py-0.5">
                  <Repeat className="h-3 w-3" />
                  Recurring
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {editHref ? (
            <Link
              href={editHref}
              onClick={(event) => event.stopPropagation()}
              aria-label="Open full task editor"
              className="flex items-center rounded-md p-1 text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
            >
              <PenSquare size={14} strokeWidth={1.8} />
            </Link>
          ) : null}

          {onFavorite && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onFavorite(!isFavorite)
              }}
              aria-label="Toggle star"
              className={cn(
                "shrink-0 flex items-center rounded-md p-1 border-none bg-transparent cursor-pointer transition-all duration-150",
                isFavorite
                  ? "text-amber-500 opacity-100"
                  : "text-muted-foreground/70 opacity-60 hover:bg-accent hover:opacity-100"
              )}
            >
              <Star size={14} fill={isFavorite ? "currentColor" : "none"} strokeWidth={1.8} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
