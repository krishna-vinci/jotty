"use client"

import { Ban, CheckSquare } from "lucide-react"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

export function SubtaskChip({ done, total, className }: { done: number; total: number; className?: string }) {
  if (total <= 0) return null
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground",
        className
      )}
      aria-label={`${done} of ${total} subtasks done`}
    >
      <CheckSquare className="h-3 w-3" aria-hidden="true" />
      {done}/{total}
    </span>
  )
}

export function BlockedBadge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-sm border border-destructive/50 px-1.5 py-0.5 text-[11px] font-medium text-destructive",
              className
            )}
          />
        }
      >
        <Ban className="h-3 w-3" aria-hidden="true" />
        Blocked
      </TooltipTrigger>
      <TooltipContent>
        Blocked by {count} open {count === 1 ? "task" : "tasks"}
      </TooltipContent>
    </Tooltip>
  )
}
