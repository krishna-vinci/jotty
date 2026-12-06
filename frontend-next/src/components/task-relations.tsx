"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { ChevronRight, Link2, Loader2, Plus, Search, X } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { fetchApiClient } from "@/lib/api-client"
import { addRelation, createSubtask, fetchRelations, removeRelation } from "@/lib/relations-api"
import { toastWithUndo, undoComplete } from "@/lib/undo"
import { cn } from "@/lib/utils"
import type { RelationKind, SearchResults, Task, TaskRelations, TaskSummary } from "@/lib/types"

interface TaskRelationsProps {
  taskId: number
  projectId: number | null
  /** Opens another task (by id). */
  onOpenTask: (taskId: number) => void
  /** Called after any change with the ids of every task whose counts may have changed. */
  onRelationsChanged?: (taskIds: number[]) => void
}

const KIND_OPTIONS: { value: RelationKind; label: string }[] = [
  { value: "blocks", label: "Blocks" },
  { value: "blocked_by", label: "Blocked by" },
  { value: "related", label: "Related to" },
  { value: "parent", label: "Parent task" },
]

function allRelatedIds(relations: TaskRelations | null): number[] {
  if (!relations) return []
  return [
    ...(relations.parent ? [relations.parent.id] : []),
    ...relations.subtasks.map((item) => item.id),
    ...relations.blocks.map((item) => item.id),
    ...relations.blocked_by.map((item) => item.id),
    ...relations.related.map((item) => item.id),
  ]
}

function TaskPicker({
  exclude,
  onPick,
  disabled,
  triggerLabel,
  triggerIcon,
}: {
  exclude: Set<number>
  onPick: (task: Task) => void
  disabled?: boolean
  triggerLabel: string
  triggerIcon?: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [debounced, setDebounced] = useState("")
  const [results, setResults] = useState<Task[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 200)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    if (!open || !debounced) return
    const controller = new AbortController()
    const run = async () => {
      setLoading(true)
      setError(false)
      try {
        const response = await fetchApiClient(`/v1/search?q=${encodeURIComponent(debounced)}&limit=8`, {
          signal: controller.signal,
        })
        if (!response.ok) throw new Error("Search failed")
        setResults(((await response.json()) as SearchResults).tasks)
        setLoading(false)
      } catch {
        if (controller.signal.aborted) return
        setResults([])
        setError(true)
        setLoading(false)
      }
    }
    void run()
    return () => controller.abort()
  }, [open, debounced])

  const visible = debounced ? results.filter((task) => !exclude.has(task.id)) : []

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setQuery("")
          setDebounced("")
          setResults([])
          setError(false)
        }
      }}
    >
      <PopoverTrigger render={<Button type="button" variant="outline" size="sm" disabled={disabled} className="gap-1.5" />}>
        {triggerIcon}
        {triggerLabel}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(20rem,calc(100vw-2rem))] gap-2 p-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search tasks"
            aria-label="Search tasks"
            autoFocus
            className="pl-8"
          />
        </div>
        <div className="max-h-56 overflow-y-auto" role="listbox" aria-label="Matching tasks">
          {loading ? (
            <p className="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Searching
            </p>
          ) : error ? (
            <p role="alert" className="py-4 text-center text-xs text-destructive">Search failed. Try again.</p>
          ) : !debounced ? (
            <p className="py-4 text-center text-xs text-muted-foreground">Type to search for a task.</p>
          ) : visible.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">No matching tasks</p>
          ) : (
            visible.map((task) => (
              <button
                key={task.id}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => {
                  setOpen(false)
                  onPick(task)
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
              >
                <span className={cn("min-w-0 flex-1 truncate", task.status === "completed" && "text-muted-foreground line-through")}>
                  {task.content}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">#{task.id}</span>
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function RelationGroup({
  title,
  items,
  busy,
  onOpen,
  onRemove,
}: {
  title: string
  items: TaskSummary[]
  busy: boolean
  onOpen: (taskId: number) => void
  onRemove: (item: TaskSummary) => void
}) {
  if (items.length === 0) return null
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      <ul className="space-y-0.5">
        {items.map((item) => (
          <li key={item.relation_id} className="group flex items-center gap-1 rounded-md hover:bg-accent/60">
            <button
              type="button"
              onClick={() => onOpen(item.id)}
              className={cn(
                "min-w-0 flex-1 truncate rounded-md px-2 py-1 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                item.status === "completed" && "text-muted-foreground line-through"
              )}
            >
              {item.content}
            </button>
            <button
              type="button"
              disabled={busy}
              aria-label={`Remove relation with ${item.content}`}
              onClick={() => onRemove(item)}
              className="shrink-0 rounded-md p-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function TaskRelationsSection({ taskId, projectId, onOpenTask, onRelationsChanged }: TaskRelationsProps) {
  const [relations, setRelations] = useState<TaskRelations | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [newSubtask, setNewSubtask] = useState("")
  const [kind, setKind] = useState<RelationKind>("blocks")

  useEffect(() => {
    const controller = new AbortController()
    const load = async () => {
      setRelations(null)
      setLoadError(null)
      try {
        setRelations(await fetchRelations(taskId, controller.signal))
      } catch (error) {
        if (controller.signal.aborted) return
        setLoadError(error instanceof Error ? error.message : "Could not load relations")
      }
    }
    void load()
    return () => controller.abort()
  }, [taskId])

  const reload = useCallback(async () => {
    setLoadError(null)
    try {
      setRelations(await fetchRelations(taskId))
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load relations")
    }
  }, [taskId])

  const exclude = useMemo(() => new Set([taskId, ...allRelatedIds(relations)]), [taskId, relations])

  const run = async (action: () => Promise<TaskRelations | void>, affected: number[]) => {
    setBusy(true)
    try {
      const next = await action()
      if (next) setRelations(next)
      else await reload()
      onRelationsChanged?.([taskId, ...affected])
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update relations")
      return false
    } finally {
      setBusy(false)
    }
  }

  const link = (other: Task, relationKind: RelationKind) =>
    run(() => addRelation(taskId, other.id, relationKind), [other.id])

  const unlink = (item: TaskSummary) => run(() => removeRelation(taskId, item.relation_id), [item.id])

  const addSubtask = async (event: React.FormEvent) => {
    event.preventDefault()
    const content = newSubtask.trim()
    if (!content || busy) return
    const created: number[] = []
    const ok = await run(async () => {
      const task = await createSubtask({ id: taskId, project_id: projectId }, content)
      created.push(task.id)
    }, created)
    if (ok) setNewSubtask("")
  }

  const toggleSubtask = async (item: TaskSummary, done: boolean) => {
    const previous = item.status ?? "pending"
    const status: Task["status"] = done ? "completed" : "pending"
    const ok = await run(async () => {
      const response = await fetchApiClient(`/v1/tasks/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      })
      if (!response.ok) throw new Error("Could not update the subtask")
    }, [item.id])
    if (!ok) return
    toastWithUndo(done ? "Subtask completed" : "Subtask reopened", async () => {
      await undoComplete(item.id, previous)
      await reload()
      onRelationsChanged?.([taskId, item.id])
    })
  }

  if (loadError && !relations) {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
        <span>{loadError}</span>
        <Button type="button" variant="outline" size="sm" onClick={() => void reload()}>
          Retry
        </Button>
      </div>
    )
  }

  if (!relations) {
    return (
      <div className="space-y-2 rounded-lg border bg-muted/20 p-4" aria-busy="true" aria-label="Loading relations">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-6 w-2/3" />
      </div>
    )
  }

  const total = relations.subtasks.length
  const done = relations.subtasks.filter((item) => item.status === "completed").length
  const hasGroups = relations.blocks.length + relations.blocked_by.length + relations.related.length > 0
  const kindOptions = relations.parent ? KIND_OPTIONS.filter((option) => option.value !== "parent") : KIND_OPTIONS

  return (
    <section aria-label="Relations" className="space-y-4 rounded-lg border bg-muted/20 p-4">
      {relations.parent ? (
        <nav aria-label="Parent task" className="flex items-center gap-1 text-sm">
          <span className="text-xs font-medium text-muted-foreground">Subtask of</span>
          <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          <button
            type="button"
            onClick={() => onOpenTask(relations.parent!.id)}
            className="min-w-0 truncate rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {relations.parent.content}
          </button>
          <button
            type="button"
            disabled={busy}
            aria-label="Remove parent"
            onClick={() => void unlink(relations.parent!)}
            className="ml-1 shrink-0 rounded-md p-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </nav>
      ) : null}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-medium">Subtasks</p>
          {total > 0 ? (
            <span className="text-xs text-muted-foreground" aria-label={`${done} of ${total} done`}>
              {done}/{total}
            </span>
          ) : null}
        </div>
        {total > 0 ? (
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            aria-label="Subtask progress"
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(done / total) * 100}%` }} />
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">No subtasks yet.</p>
        )}
        {total > 0 ? (
          <ul className="space-y-0.5">
            {relations.subtasks.map((item) => (
              <li key={item.relation_id} className="flex items-center gap-2 rounded-md px-1 hover:bg-accent/60">
                <Checkbox
                  checked={item.status === "completed"}
                  disabled={busy}
                  onCheckedChange={(checked) => void toggleSubtask(item, !!checked)}
                  aria-label={`Mark "${item.content}" as done`}
                />
                <button
                  type="button"
                  onClick={() => onOpenTask(item.id)}
                  className={cn(
                    "min-w-0 flex-1 truncate rounded-md px-1 py-1 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    item.status === "completed" && "text-muted-foreground line-through"
                  )}
                >
                  {item.content}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Unlink subtask ${item.content}`}
                  onClick={() => void unlink(item)}
                  className="shrink-0 rounded-md p-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <form onSubmit={(event) => void addSubtask(event)} className="flex flex-wrap items-center gap-2">
          <Input
            value={newSubtask}
            onChange={(event) => setNewSubtask(event.target.value)}
            placeholder="Add subtask"
            aria-label="Add subtask"
            disabled={busy}
            className="h-8 min-w-0 flex-1"
          />
          <Button type="submit" size="sm" variant="outline" disabled={busy || !newSubtask.trim()} className="gap-1.5">
            <Plus className="h-4 w-4" />
            Add
          </Button>
          <TaskPicker
            exclude={exclude}
            disabled={busy}
            triggerLabel="Link existing"
            triggerIcon={<Link2 className="h-4 w-4" />}
            onPick={(task) => void link(task, "subtask")}
          />
        </form>
      </div>

      <RelationGroup title="Blocks" items={relations.blocks} busy={busy} onOpen={onOpenTask} onRemove={(item) => void unlink(item)} />
      <RelationGroup title="Blocked by" items={relations.blocked_by} busy={busy} onOpen={onOpenTask} onRemove={(item) => void unlink(item)} />
      <RelationGroup title="Related" items={relations.related} busy={busy} onOpen={onOpenTask} onRemove={(item) => void unlink(item)} />
      {hasGroups ? null : <p className="text-xs text-muted-foreground">No blocking or related tasks.</p>}

      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={kindOptions.some((option) => option.value === kind) ? kind : "blocks"}
          onValueChange={(value) => value && setKind(value as RelationKind)}
        >
          <SelectTrigger className="w-40" aria-label="Relation kind">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {kindOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <TaskPicker
          exclude={exclude}
          disabled={busy}
          triggerLabel="Add relation"
          triggerIcon={<Plus className="h-4 w-4" />}
          onPick={(task) => void link(task, kindOptions.some((option) => option.value === kind) ? kind : "blocks")}
        />
      </div>
    </section>
  )
}
