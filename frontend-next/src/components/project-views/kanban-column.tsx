"use client"

import { useEffect, useRef, useState } from "react"
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { useDroppable } from "@dnd-kit/core"
import { CSS } from "@dnd-kit/utilities"
import { CheckCircle2, GripVertical, MoreHorizontal, Plus } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import type { KanbanBucket, Task } from "@/lib/types"
import { SortableKanbanCard } from "./kanban-card"
import { cardId, columnId, dropId } from "./kanban-utils"

export interface KanbanColumnProps {
  bucket: KanbanBucket
  tasks: Task[]
  /** Cards left out of a long done column; the full count stays in totalCount. */
  hiddenCount: number
  onShowMore: () => void
  totalCount: number
  isOnlyBucket: boolean
  onRename: (title: string) => void
  onSetLimit: (limit: number) => void
  onSetDone: (isDone: boolean) => void
  onSetDefault: () => void
  onDelete: () => void
  onAddTask: (title: string) => Promise<void> | void
  onOpenTask: (task: Task) => void
  onToggleTask: (task: Task, done: boolean) => void
}

type HeaderMode = "idle" | "rename" | "limit"

export function KanbanColumn({
  bucket,
  tasks,
  hiddenCount,
  onShowMore,
  totalCount,
  isOnlyBucket,
  onRename,
  onSetLimit,
  onSetDone,
  onSetDefault,
  onDelete,
  onAddTask,
  onOpenTask,
  onToggleTask,
}: KanbanColumnProps) {
  const [mode, setMode] = useState<HeaderMode>("idle")
  const [draft, setDraft] = useState("")
  const [adding, setAdding] = useState(false)
  const [newTitle, setNewTitle] = useState("")
  const [confirmDelete, setConfirmDelete] = useState(false)
  const headerInput = useRef<HTMLInputElement>(null)

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: columnId(bucket.id),
    data: { type: "column", bucketId: bucket.id },
  })
  const { setNodeRef: setDropRef } = useDroppable({ id: dropId(bucket.id), data: { type: "drop", bucketId: bucket.id } })

  useEffect(() => {
    if (mode === "idle") return
    const timer = window.setTimeout(() => {
      headerInput.current?.focus()
      headerInput.current?.select()
    }, 80)
    return () => window.clearTimeout(timer)
  }, [mode])

  const full = bucket.limit > 0 && totalCount >= bucket.limit

  const startRename = () => {
    setDraft(bucket.title)
    setMode("rename")
  }

  const startLimit = () => {
    setDraft(String(bucket.limit))
    setMode("limit")
  }

  const commitHeader = () => {
    if (mode === "rename") {
      const title = draft.trim()
      if (title && title !== bucket.title) onRename(title)
    } else if (mode === "limit") {
      const value = Math.max(0, Math.floor(Number(draft)))
      if (Number.isFinite(value) && value !== bucket.limit) onSetLimit(value)
    }
    setMode("idle")
  }

  const submitNewTask = async () => {
    const title = newTitle.trim()
    if (!title) return
    setNewTitle("")
    await onAddTask(title)
  }

  return (
    <section
      ref={setNodeRef}
      aria-label={`${bucket.title} column`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("flex w-72 shrink-0 flex-col rounded-xl border bg-muted/30", isDragging && "opacity-60")}
    >
      <header className="flex items-center gap-1 px-2 py-2">
        <button
          type="button"
          aria-label={`Drag column ${bucket.title}`}
          className="cursor-grab touch-none rounded-sm p-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="h-4 w-4" />
        </button>

        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {mode === "rename" || mode === "limit" ? (
            <Input
              ref={headerInput}
              value={draft}
              type={mode === "limit" ? "number" : "text"}
              min={mode === "limit" ? 0 : undefined}
              aria-label={mode === "limit" ? "Column limit (0 for none)" : "Column title"}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commitHeader}
              onKeyDown={(event) => {
                if (event.key === "Enter") commitHeader()
                if (event.key === "Escape") setMode("idle")
              }}
              className="h-7 px-2 text-sm"
            />
          ) : (
            <>
              {bucket.is_done ? <CheckCircle2 aria-label="Done column" className="h-4 w-4 shrink-0 text-primary" /> : null}
              <h3 className="truncate text-sm font-semibold" onDoubleClick={startRename} title="Double-click to rename">
                {bucket.title}
              </h3>
              <span className={cn("shrink-0 text-xs", full ? "font-medium text-destructive" : "text-muted-foreground")}>
                {bucket.limit > 0 ? `${totalCount}/${bucket.limit}` : totalCount}
              </span>
              {bucket.is_default ? (
                <span className="shrink-0 rounded-sm border px-1 text-[10px] text-muted-foreground">Default</span>
              ) : null}
            </>
          )}
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button type="button" variant="ghost" size="icon" aria-label={`Column actions for ${bucket.title}`} className="h-7 w-7" />}
          >
            <MoreHorizontal className="h-4 w-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onClick={startRename}>Rename</DropdownMenuItem>
            <DropdownMenuItem onClick={startLimit}>Set limit</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onSetDone(!bucket.is_done)}>
              {bucket.is_done ? "Unmark as done bucket" : "Mark as done bucket"}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={bucket.is_default} onClick={onSetDefault}>
              Set as default
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" disabled={isOnlyBucket} onClick={() => setConfirmDelete(true)}>
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <div
        ref={setDropRef}
        className="flex min-h-16 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2"
        style={{ maxHeight: "calc(100vh - 20rem)" }}
      >
        {hiddenCount > 0 ? (
          <Button type="button" variant="ghost" size="sm" className="shrink-0 text-muted-foreground" onClick={onShowMore}>
            Show {hiddenCount} more
          </Button>
        ) : null}
        <SortableContext items={tasks.map((task) => cardId(task.id))} strategy={verticalListSortingStrategy}>
          {tasks.map((task) => (
            <SortableKanbanCard key={task.id} task={task} bucketId={bucket.id} onOpen={onOpenTask} onToggleDone={onToggleTask} />
          ))}
        </SortableContext>
        {tasks.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed py-6 text-xs text-muted-foreground">
            No tasks
          </div>
        ) : null}
      </div>

      <footer className="border-t px-2 py-2">
        {adding ? (
          <Input
            autoFocus
            value={newTitle}
            aria-label={`New task in ${bucket.title}`}
            placeholder="Task title, Enter to add"
            onChange={(event) => setNewTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void submitNewTask()
              if (event.key === "Escape") {
                setAdding(false)
                setNewTitle("")
              }
            }}
            onBlur={() => {
              if (!newTitle.trim()) setAdding(false)
            }}
            className="h-8"
          />
        ) : (
          <Button type="button" variant="ghost" size="sm" className="w-full justify-start gap-2 text-muted-foreground" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />
            Add task
          </Button>
        )}
      </footer>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {bucket.title}?</DialogTitle>
            <DialogDescription>Its tasks will move to the default column.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setConfirmDelete(false)
                onDelete()
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
