"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  closestCenter,
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import { arrayMove, horizontalListSortingStrategy, SortableContext, sortableKeyboardCoordinates } from "@dnd-kit/sortable"
import { Plus } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { fetchApiClient } from "@/lib/api-client"
import { toastWithUndo, undoMove } from "@/lib/undo"
import type { KanbanBucket, Project, Task } from "@/lib/types"
import { applyTaskFilters, type TaskFilters } from "./filters-popover"
import { KanbanCardOverlay } from "./kanban-card"
import { KanbanColumn } from "./kanban-column"
import { columnId, computePosition, dropPosition, limitColumn, readApiError, sortByPosition } from "./kanban-utils"
import type { TaskUpdateHandler } from "./types"

export interface KanbanViewProps {
  project: Project
  tasks: Task[]
  onTaskUpdate: TaskUpdateHandler
  onOpenTask: (task: Task) => void
  onTasksChange?: (updater: (prev: Task[]) => Task[]) => void
  onTaskAdd?: (task: Task) => void
  filters?: TaskFilters
}

const JSON_HEADERS = { "Content-Type": "application/json" }

const collisionDetection: CollisionDetection = (args) => {
  const isColumn = args.active.data.current?.type === "column"
  const droppableContainers = args.droppableContainers.filter((container) =>
    isColumn ? container.data.current?.type === "column" : container.data.current?.type !== "column"
  )
  return isColumn ? closestCenter({ ...args, droppableContainers }) : closestCorners({ ...args, droppableContainers })
}

function parseId(id: string | number, prefix: string): number | null {
  const value = String(id)
  return value.startsWith(prefix) ? Number(value.slice(prefix.length)) : null
}

export function KanbanView({ project, tasks, onTaskUpdate, onOpenTask, onTasksChange, onTaskAdd, filters }: KanbanViewProps) {
  const [buckets, setBuckets] = useState<KanbanBucket[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<Record<number, number[]> | null>(null)
  const [activeTaskId, setActiveTaskId] = useState<number | null>(null)
  const [addingBucket, setAddingBucket] = useState(false)
  const [bucketTitle, setBucketTitle] = useState("")
  const [expandedBuckets, setExpandedBuckets] = useState<Set<number>>(() => new Set())

  const tasksRef = useRef(tasks)
  tasksRef.current = tasks
  const bucketsRef = useRef(buckets)
  bucketsRef.current = buckets

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    })
  )

  const fetchBuckets = useCallback(async () => {
    const response = await fetchApiClient(`/v1/projects/${project.id}/buckets`)
    if (!response.ok) throw new Error(await readApiError(response, "Could not load the board"))
    return (await response.json()) as KanbanBucket[]
  }, [project.id])

  const fetchTasks = useCallback(async () => {
    const response = await fetchApiClient(`/v1/tasks?project_id=${project.id}`)
    if (!response.ok) throw new Error(await readApiError(response, "Could not load tasks"))
    return (await response.json()) as Task[]
  }, [project.id])

  const refreshAll = useCallback(async () => {
    const nextBuckets = await fetchBuckets()
    const nextTasks = await fetchTasks()
    setBuckets(nextBuckets)
    onTasksChange?.(() => nextTasks)
  }, [fetchBuckets, fetchTasks, onTasksChange])

  const load = useCallback(async () => {
    try {
      await refreshAll()
      setError(null)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load the board")
    } finally {
      setLoading(false)
    }
  }, [refreshAll])

  useEffect(() => {
    void load()
    // load once per mount; project is fixed for this page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const retry = () => {
    setLoading(true)
    setError(null)
    void load()
  }

  const silentRefresh = useCallback(async () => {
    try {
      await refreshAll()
    } catch (refreshError) {
      toast.error(refreshError instanceof Error ? refreshError.message : "Could not refresh the board")
    }
  }, [refreshAll])

  const visibleTasks = useMemo(
    () => (filters ? applyTaskFilters(tasks, { ...filters, showDone: true }) : tasks),
    [tasks, filters]
  )

  const sortedBuckets = useMemo(() => [...buckets].sort((a, b) => a.position - b.position), [buckets])

  const columns = useMemo(() => {
    const map: Record<number, number[]> = {}
    for (const bucket of buckets) map[bucket.id] = []
    for (const task of sortByPosition(visibleTasks)) {
      if (task.bucket_id != null && map[task.bucket_id]) map[task.bucket_id].push(task.id)
    }
    return map
  }, [buckets, visibleTasks])

  const totals = useMemo(() => {
    const map: Record<number, number> = {}
    for (const task of tasks) {
      if (task.bucket_id != null) map[task.bucket_id] = (map[task.bucket_id] ?? 0) + 1
    }
    return map
  }, [tasks])

  const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks])
  const shown = preview ?? columns

  const patchBucket = async (id: number, body: Record<string, unknown>) => {
    const response = await fetchApiClient(`/v1/buckets/${id}`, {
      method: "PATCH",
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(await readApiError(response, "Could not update the column"))
    return (await response.json()) as KanbanBucket
  }

  const updateBucket = async (id: number, local: Partial<KanbanBucket>, body: Record<string, unknown>, refresh: boolean) => {
    const previous = bucketsRef.current
    setBuckets((prev) => prev.map((bucket) => (bucket.id === id ? { ...bucket, ...local } : bucket)))
    try {
      const saved = await patchBucket(id, body)
      if (refresh) await silentRefresh()
      else setBuckets((prev) => prev.map((bucket) => (bucket.id === id ? saved : bucket)))
    } catch (updateError) {
      setBuckets(previous)
      toast.error(updateError instanceof Error ? updateError.message : "Could not update the column")
    }
  }

  const deleteBucket = async (id: number) => {
    try {
      const response = await fetchApiClient(`/v1/buckets/${id}`, { method: "DELETE" })
      if (!response.ok) throw new Error(await readApiError(response, "Could not delete the column"))
      await silentRefresh()
    } catch (deleteError) {
      toast.error(deleteError instanceof Error ? deleteError.message : "Could not delete the column")
    }
  }

  const addBucket = async () => {
    const title = bucketTitle.trim()
    if (!title) return
    setBucketTitle("")
    try {
      const response = await fetchApiClient(`/v1/projects/${project.id}/buckets`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ title }),
      })
      if (!response.ok) throw new Error(await readApiError(response, "Could not add the column"))
      const created = (await response.json()) as KanbanBucket
      setBuckets((prev) => [...prev, created])
    } catch (addError) {
      toast.error(addError instanceof Error ? addError.message : "Could not add the column")
    }
  }

  const moveTask = async (task: Task, bucketId: number, position: number, withUndo = false) => {
    const previous = task
    const target = bucketsRef.current.find((bucket) => bucket.id === bucketId)
    const source = bucketsRef.current.find((bucket) => bucket.id === task.bucket_id)
    let status = task.status
    if (target && target.id !== source?.id) {
      if (target.is_done) status = "completed"
      else if (source?.is_done) status = "pending"
    }
    onTasksChange?.((prev) =>
      prev.map((item) => (item.id === task.id ? { ...item, bucket_id: bucketId, kanban_position: position, status } : item))
    )
    try {
      const response = await fetchApiClient(`/v1/tasks/${task.id}/move`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ bucket_id: bucketId, position }),
      })
      if (!response.ok) throw new Error(await readApiError(response, "Could not move the task"))
      const saved = (await response.json()) as Task
      onTasksChange?.((prev) => prev.map((item) => (item.id === saved.id ? saved : item)))
      if (withUndo && previous.bucket_id != null && previous.kanban_position != null) {
        const originalBucket = previous.bucket_id
        const originalPosition = previous.kanban_position
        toastWithUndo("Task moved", async () => {
          const reverted = await undoMove(saved.id, originalBucket, originalPosition)
          onTasksChange?.((prev) => prev.map((item) => (item.id === reverted.id ? reverted : item)))
        })
      }
      return saved
    } catch (moveError) {
      onTasksChange?.((prev) => prev.map((item) => (item.id === previous.id ? previous : item)))
      toast.error(moveError instanceof Error ? moveError.message : "Could not move the task")
      return null
    }
  }

  const addTask = async (bucket: KanbanBucket, title: string) => {
    if (bucket.limit > 0 && (totals[bucket.id] ?? 0) >= bucket.limit) {
      toast.error("Bucket limit reached")
      return
    }
    try {
      const response = await fetchApiClient("/v1/tasks", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ content: title, project_id: project.id }),
      })
      if (!response.ok) throw new Error(await readApiError(response, "Could not create the task"))
      let created = (await response.json()) as Task
      onTaskAdd?.(created)
      if (created.bucket_id !== bucket.id) {
        const last = tasksRef.current
          .filter((task) => task.bucket_id === bucket.id && task.id !== created.id)
          .reduce((max, task) => Math.max(max, task.kanban_position ?? 0), 0)
        const moved = await moveTask(created, bucket.id, computePosition(last || null, null))
        if (moved) created = moved
      }
    } catch (addError) {
      toast.error(addError instanceof Error ? addError.message : "Could not create the task")
    }
  }

  const toggleTask = (task: Task, done: boolean) => {
    void onTaskUpdate(task.id, { status: done ? "completed" : "pending" })
  }

  const findContainer = (id: string | number, map: Record<number, number[]>): number | null => {
    const drop = parseId(id, "drop-")
    if (drop !== null) return drop
    const taskId = parseId(id, "task-")
    if (taskId === null) return null
    const entry = Object.entries(map).find(([, ids]) => ids.includes(taskId))
    return entry ? Number(entry[0]) : null
  }

  const handleDragStart = (event: DragStartEvent) => {
    const taskId = parseId(event.active.id, "task-")
    if (taskId !== null) {
      setActiveTaskId(taskId)
      setPreview(Object.fromEntries(Object.entries(columns).map(([key, ids]) => [key, [...ids]])))
    }
  }

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event
    const taskId = parseId(active.id, "task-")
    if (taskId === null || !over || !preview) return
    const from = findContainer(active.id, preview)
    const to = findContainer(over.id, preview)
    if (from === null || to === null || from === to) return
    setPreview((current) => {
      if (!current) return current
      const source = current[from].filter((id) => id !== taskId)
      const destination = [...current[to]]
      const overTaskId = parseId(over.id, "task-")
      const overIndex = overTaskId !== null ? destination.indexOf(overTaskId) : -1
      const insertAt = overIndex >= 0 ? overIndex : destination.length
      destination.splice(insertAt, 0, taskId)
      return { ...current, [from]: source, [to]: destination }
    })
  }

  const finishCardDrag = (event: DragEndEvent, taskId: number) => {
    const { active, over } = event
    const working = preview
    setPreview(null)
    setActiveTaskId(null)
    if (!over || !working) return
    const task = taskById.get(taskId)
    if (!task) return

    const container = findContainer(active.id, working)
    if (container === null) return
    let ids = working[container]
    const overTaskId = parseId(over.id, "task-")
    if (overTaskId !== null && findContainer(over.id, working) === container) {
      const from = ids.indexOf(taskId)
      const to = ids.indexOf(overTaskId)
      if (from !== to && from >= 0 && to >= 0) ids = arrayMove(ids, from, to)
    }

    const index = ids.indexOf(taskId)
    const originalIds = columns[container] ?? []
    const sameColumn = task.bucket_id === container
    if (sameColumn && originalIds.indexOf(taskId) === index) return

    const bucket = bucketsRef.current.find((item) => item.id === container)
    if (!sameColumn && bucket && bucket.limit > 0 && (totals[container] ?? 0) >= bucket.limit) {
      toast.error("Bucket limit reached")
      return
    }

    const fullColumn = sortByPosition(tasksRef.current.filter((item) => item.bucket_id === container)).map((item) => item.id)
    const position = dropPosition(ids, taskId, (id) => taskById.get(id)?.kanban_position, fullColumn)
    void moveTask(task, container, position, true)
  }

  const finishColumnDrag = async (event: DragEndEvent, bucketId: number) => {
    const { over } = event
    const overBucketId = over ? parseId(over.id, "col-") : null
    if (overBucketId === null || overBucketId === bucketId) return
    const ordered = sortedBuckets
    const from = ordered.findIndex((bucket) => bucket.id === bucketId)
    const to = ordered.findIndex((bucket) => bucket.id === overBucketId)
    if (from < 0 || to < 0) return
    const next = arrayMove(ordered, from, to)
    const prevBucket = next[to - 1]
    const nextBucket = next[to + 1]
    const position = computePosition(prevBucket?.position, nextBucket?.position)
    const previous = bucketsRef.current
    setBuckets((prev) => prev.map((bucket) => (bucket.id === bucketId ? { ...bucket, position } : bucket)))
    try {
      await patchBucket(bucketId, { position })
    } catch (columnError) {
      setBuckets(previous)
      toast.error(columnError instanceof Error ? columnError.message : "Could not reorder the column")
    }
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const taskId = parseId(event.active.id, "task-")
    if (taskId !== null) {
      finishCardDrag(event, taskId)
      return
    }
    const bucketId = parseId(event.active.id, "col-")
    if (bucketId !== null) void finishColumnDrag(event, bucketId)
  }

  const handleDragCancel = () => {
    setPreview(null)
    setActiveTaskId(null)
  }

  if (loading) {
    return (
      <div className="flex gap-4 overflow-x-auto pb-2" aria-busy="true" aria-label="Loading board">
        {[0, 1, 2].map((index) => (
          <div key={index} className="w-72 shrink-0 space-y-2 rounded-xl border bg-muted/30 p-2">
            <Skeleton className="h-7 w-32" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ))}
      </div>
    )
  }

  if (error) {
    return (
      <Card className="w-full shadow-none">
        <CardContent className="flex flex-col items-center gap-3 p-6 text-sm">
          <p className="text-destructive">{error}</p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Retry
          </Button>
        </CardContent>
      </Card>
    )
  }

  const activeTask = activeTaskId !== null ? taskById.get(activeTaskId) : undefined

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <div className="flex items-start gap-4 overflow-x-auto pb-3">
        <SortableContext items={sortedBuckets.map((bucket) => columnId(bucket.id))} strategy={horizontalListSortingStrategy}>
          {sortedBuckets.map((bucket) => {
            const { shown: cardIds, hidden } = limitColumn(shown[bucket.id] ?? [], bucket.is_done, expandedBuckets.has(bucket.id))
            return (
              <KanbanColumn
                key={bucket.id}
                bucket={bucket}
                tasks={cardIds.map((id) => taskById.get(id)).filter((task): task is Task => !!task)}
                hiddenCount={hidden}
                onShowMore={() => setExpandedBuckets((prev) => new Set(prev).add(bucket.id))}
                totalCount={totals[bucket.id] ?? 0}
                isOnlyBucket={sortedBuckets.length <= 1}
                onRename={(title) => void updateBucket(bucket.id, { title }, { title }, false)}
                onSetLimit={(limit) => void updateBucket(bucket.id, { limit }, { limit }, false)}
                onSetDone={(isDone) => void updateBucket(bucket.id, { is_done: isDone }, { is_done: isDone }, true)}
                onSetDefault={() => void updateBucket(bucket.id, { is_default: true }, { is_default: true }, true)}
                onDelete={() => void deleteBucket(bucket.id)}
                onAddTask={(title) => addTask(bucket, title)}
                onOpenTask={onOpenTask}
                onToggleTask={toggleTask}
              />
            )
          })}
        </SortableContext>

        <div className="w-72 shrink-0">
          {addingBucket ? (
            <Input
              autoFocus
              value={bucketTitle}
              aria-label="New column title"
              placeholder="Column title, Enter to add"
              onChange={(event) => setBucketTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void addBucket()
                if (event.key === "Escape") {
                  setAddingBucket(false)
                  setBucketTitle("")
                }
              }}
              onBlur={() => {
                if (!bucketTitle.trim()) setAddingBucket(false)
              }}
            />
          ) : (
            <Button type="button" variant="outline" className="w-full justify-start gap-2 border-dashed" onClick={() => setAddingBucket(true)}>
              <Plus className="h-4 w-4" />
              Add bucket
            </Button>
          )}
        </div>
      </div>

      <DragOverlay>{activeTask ? <KanbanCardOverlay task={activeTask} /> : null}</DragOverlay>
    </DndContext>
  )
}
