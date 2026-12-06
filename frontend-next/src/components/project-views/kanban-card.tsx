"use client"

import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"

import { LabelBadge } from "@/components/label-badge"
import { BlockedBadge, SubtaskChip } from "@/components/task-badges"
import { useUserPreferences } from "@/components/user-preferences-provider"
import { Checkbox } from "@/components/ui/checkbox"
import { formatDateInTimeZone, getDateKeyInTimeZone, getTodayDateKey } from "@/lib/timezone"
import { cn } from "@/lib/utils"
import type { Task } from "@/lib/types"
import { cardId } from "./kanban-utils"

interface KanbanCardProps {
  task: Task
  onOpen?: (task: Task) => void
  onToggleDone?: (task: Task, done: boolean) => void
}

function CardContent({ task, onToggleDone }: Pick<KanbanCardProps, "task" | "onToggleDone">) {
  const { timezone } = useUserPreferences()
  const done = task.status === "completed"
  const dueLabel = formatDateInTimeZone(task.due_date, timezone)
  const dueKey = getDateKeyInTimeZone(task.due_date, timezone)
  const overdue = !done && !!dueKey && dueKey < getTodayDateKey(timezone)

  return (
    <div className="flex items-start gap-2">
      <div
        className="pt-0.5"
        role="presentation"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <Checkbox
          checked={done}
          onCheckedChange={(checked) => onToggleDone?.(task, !!checked)}
          aria-label={`Mark "${task.content}" as done`}
        />
      </div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className={cn("line-clamp-2 text-sm font-medium", done && "text-muted-foreground line-through")}>{task.content}</p>
        {task.labels?.length ? (
          <div className="flex flex-wrap gap-1">
            {task.labels.map((label) => (
              <LabelBadge key={label.id} label={label} className="rounded-sm px-1.5 py-0.5 text-[11px]" />
            ))}
          </div>
        ) : null}
        {(task.subtask_count ?? 0) > 0 || (task.blocked_by_count ?? 0) > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <SubtaskChip done={task.subtask_done_count ?? 0} total={task.subtask_count ?? 0} />
            <BlockedBadge count={task.blocked_by_count ?? 0} />
          </div>
        ) : null}
        {dueLabel || (task.priority !== null && task.priority >= 3) ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {dueLabel ? (
              <span
                className={cn(
                  "rounded-sm px-1.5 py-0.5",
                  overdue ? "bg-destructive/15 text-destructive" : "bg-muted text-muted-foreground"
                )}
              >
                {dueLabel}
              </span>
            ) : null}
            {task.priority !== null && task.priority >= 3 ? (
              <span className="rounded-sm border px-1.5 py-0.5 font-medium">P{task.priority}</span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}

const cardClass =
  "w-full cursor-grab rounded-lg border bg-card p-2.5 text-left text-card-foreground shadow-sm outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"

export function KanbanCardOverlay({ task }: { task: Task }) {
  return (
    <div className={cn(cardClass, "rotate-1 shadow-lg")}>
      <CardContent task={task} />
    </div>
  )
}

export function SortableKanbanCard({ task, bucketId, onOpen, onToggleDone }: KanbanCardProps & { bucketId: number }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: cardId(task.id),
    data: { type: "card", taskId: task.id, bucketId },
  })

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={{ transform: CSS.Transform.toString(transform), transition, touchAction: "manipulation" }}
      className={cn(cardClass, isDragging && "opacity-40")}
      onClick={() => onOpen?.(task)}
      onKeyDown={(event) => {
        listeners?.onKeyDown?.(event)
        if (event.key === "Enter" && event.target === event.currentTarget) {
          event.preventDefault()
          onOpen?.(task)
        }
      }}
    >
      <CardContent task={task} onToggleDone={onToggleDone} />
    </div>
  )
}
