"use client"

import { cn } from "@/lib/utils"
import { Checkbox } from "@/components/ui/checkbox"
import { useUserPreferences } from "@/components/user-preferences-provider"
import { formatDateInTimeZone } from "@/lib/timezone"
import { Repeat, Star } from "lucide-react"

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
  projectColor?: string
}

export function TaskRow({
  taskId,
  title,
  projectName,
  isFavorite,
  checked,
  onCheckedChange,
  onFavorite,
  dueDateStr,
  isRecurring,
}: TaskRowProps) {
  const { timezone } = useUserPreferences()
  const isCompleted = checked
  const dueLabel = formatDateInTimeZone(dueDateStr, timezone)

  return (
    <div
      className={cn(
        "group flex items-center gap-3 px-3.5 py-2.5 rounded-lg transition-all duration-150 cursor-pointer relative w-full",
        isCompleted ? "opacity-50" : "opacity-100",
        "hover:bg-accent/80 hover:shadow-[0_1px_8px_rgba(0,0,0,0.08)] hover:z-10 z-0 bg-transparent shadow-none"
      )}
    >
      <div className="flex w-full items-center gap-3">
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
            aria-label="Toggle task"
          />
        </div>

        {/* Badge */}
        <span
            className={cn(
              "shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-md border",
              isCompleted
                ? "border-amber-500/20 text-amber-600/50 bg-amber-500/10"
                : "border-amber-500/40 text-amber-700 dark:text-amber-500 bg-amber-500/15"
            )}
          >
            {projectName ?? "Inbox"}
          </span>

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span
            className={cn(
              "text-[13.5px] leading-relaxed truncate",
              isCompleted ? "text-muted-foreground line-through" : "text-card-foreground"
            )}
          >
            {title}
          </span>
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

        {/* Star */}
        {onFavorite && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onFavorite(!isFavorite)
            }}
            aria-label="Toggle star"
            className={cn(
              "shrink-0 flex items-center p-0.5 border-none bg-transparent cursor-pointer transition-all duration-150",
              isFavorite
                ? "text-amber-500 opacity-100"
                : "text-muted-foreground/70 opacity-60 hover:opacity-100"
            )}
          >
            <Star size={14} fill={isFavorite ? "currentColor" : "none"} strokeWidth={1.8} />
          </button>
        )}
      </div>
    </div>
  )
}
