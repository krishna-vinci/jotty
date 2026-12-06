"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import { CalendarClock, PenSquare, Repeat, Tags, Trash2 } from "lucide-react"

import { fetchApiClient } from "@/lib/api-client"
import { useUserPreferences } from "@/components/user-preferences-provider"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { LabelBadge } from "@/components/label-badge"
import { TaskActivity } from "@/components/task-activity"
import { TaskRelationsSection } from "@/components/task-relations"
import type { Label, Task } from "@/lib/types"
import { formatRepeatRule } from "@/lib/task-schedule"
import { fromDateTimeLocal, toDateTimeLocal } from "@/lib/timezone"
import { toastWithUndo, undoDelete } from "@/lib/undo"
import { Input } from "./ui/input"

function stripHtml(html: string | null | undefined) {
  if (!html) {
    return ""
  }

  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
}

interface TaskDetailsProps {
  task: Task | null
  isOpen: boolean
  onClose: () => void
  onTaskUpdate: (task: Task) => void
  onTaskDelete: (taskId: number) => void
  onTaskRestore?: (task: Task) => void
  /** Open another task (parent, subtask, ...). Defaults to navigating to the task page. */
  onOpenTask?: (task: Task) => void
  /** Called with the ids of every task whose relation counts may have changed. */
  onRelationsChanged?: (taskIds: number[]) => void
}

const LABEL_COLORS = ["#2563eb", "#0891b2", "#16a34a", "#d97706", "#dc2626", "#7c3aed", "#db2777"]

function getRandomLabelColor() {
  return LABEL_COLORS[Math.floor(Math.random() * LABEL_COLORS.length)]
}

export function TaskDetails({ task, isOpen, onClose, onTaskUpdate, onTaskDelete, onTaskRestore, onOpenTask, onRelationsChanged }: TaskDetailsProps) {
  const router = useRouter()
  const { timezone } = useUserPreferences()
  const [editableTask, setEditableTask] = useState<Task | null>(task)
  const [availableLabels, setAvailableLabels] = useState<Label[]>([])
  const [labelQuery, setLabelQuery] = useState("")
  const [labelsLoading, setLabelsLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<"details" | "activity">("details")
  const [activityVersion, setActivityVersion] = useState(0)

  useEffect(() => {
    setEditableTask(task)
    setLabelQuery("")
    setError(null)
  }, [task])

  useEffect(() => {
    if (!isOpen) {
      return
    }

    const loadLabels = async () => {
      setLabelsLoading(true)
      try {
        const response = await fetchApiClient("/v1/labels")
        if (!response.ok) {
          throw new Error(await response.text())
        }

        setAvailableLabels((await response.json()) as Label[])
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : "Failed to load labels")
      } finally {
        setLabelsLoading(false)
      }
    }

    void loadLabels()
  }, [isOpen])

  const filteredLabels = useMemo(() => {
    const query = labelQuery.trim().toLowerCase()
    return [...availableLabels]
      .sort((a, b) => a.title.localeCompare(b.title))
      .filter((label) => !query || label.title.toLowerCase().includes(query) || label.description?.toLowerCase().includes(query))
  }, [availableLabels, labelQuery])

  const canCreateLabel = useMemo(() => {
    const query = labelQuery.trim()
    if (!query) {
      return false
    }

    return !availableLabels.some((label) => label.title.toLowerCase() === query.toLowerCase())
  }, [availableLabels, labelQuery])

  if (!task || !editableTask) {
    return null
  }

  const notePreview = stripHtml(editableTask.description).slice(0, 180)

  const handleFieldChange = <K extends keyof Task>(field: K, value: Task[K]) => {
    setEditableTask((current) => (current ? { ...current, [field]: value } : current))
  }

  const toggleLabel = (label: Label) => {
    setEditableTask((current) => {
      if (!current) {
        return current
      }

      const currentLabels = current.labels ?? []
      const hasLabel = currentLabels.some((item) => item.id === label.id)
      return {
        ...current,
        labels: hasLabel ? currentLabels.filter((item) => item.id !== label.id) : [...currentLabels, label],
      }
    })
  }

  const createLabel = async () => {
    const title = labelQuery.trim()
    if (!title) {
      return
    }

    setLabelsLoading(true)
    try {
      const response = await fetchApiClient("/v1/labels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, hex_color: getRandomLabelColor() }),
      })

      if (!response.ok) {
        throw new Error(await response.text())
      }

      const label = (await response.json()) as Label
      setAvailableLabels((current) => [...current, label])
      setEditableTask((current) => (current ? { ...current, labels: [...(current.labels ?? []), label] } : current))
      setLabelQuery("")
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Failed to create label")
    } finally {
      setLabelsLoading(false)
    }
  }

  const syncLabels = async () => {
    const originalLabelIds = new Set((task.labels ?? []).map((label) => label.id))
    const nextLabels = editableTask.labels ?? []
    const nextLabelIds = new Set(nextLabels.map((label) => label.id))

    for (const label of task.labels ?? []) {
      if (!nextLabelIds.has(label.id)) {
        const response = await fetchApiClient(`/v1/tasks/${task.id}/labels/${label.id}`, { method: "DELETE" })
        if (!response.ok) {
          throw new Error(await response.text())
        }
      }
    }

    for (const label of nextLabels) {
      if (!originalLabelIds.has(label.id)) {
        const response = await fetchApiClient(`/v1/tasks/${task.id}/labels?label_id=${label.id}`, { method: "POST" })
        if (!response.ok) {
          throw new Error(await response.text())
        }
      }
    }
  }

  const fetchTaskById = async (taskId: number) => {
    const response = await fetchApiClient(`/v1/tasks/${taskId}`)
    if (!response.ok) {
      throw new Error(await response.text())
    }
    return (await response.json()) as Task
  }

  const refreshTask = () => fetchTaskById(task.id)

  const openRelatedTask = async (taskId: number) => {
    if (!onOpenTask) {
      router.push(`/tasks/${taskId}`)
      return
    }
    try {
      onOpenTask(await fetchTaskById(taskId))
    } catch {
      router.push(`/tasks/${taskId}`)
    }
  }

  const handleUpdate = async () => {
    setSaving(true)
    try {
      setError(null)

      const res = await fetchApiClient(`/v1/tasks/${editableTask.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: editableTask.content,
          due_date: editableTask.due_date,
          repeat_rule: editableTask.repeat_rule ?? null,
          start_date: editableTask.start_date ?? null,
          end_date: editableTask.end_date ?? null,
        }),
      })
      if (!res.ok) {
        const message = await res.text()
        throw new Error(message || "Failed to update task")
      }

      try {
        await syncLabels()
        const updated = await refreshTask()
        setActivityVersion((value) => value + 1)
        onTaskUpdate(updated)
        onClose()
      } catch (labelError) {
        const refreshedTask = await refreshTask()
        setEditableTask(refreshedTask)
        onTaskUpdate(refreshedTask)
        setActivityVersion((value) => value + 1)
        setError(labelError instanceof Error ? `Task saved, but labels could not be fully updated: ${labelError.message}` : "Task saved, but labels could not be fully updated")
      }
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Failed to update task")
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    try {
      const response = await fetchApiClient(`/v1/tasks/${task.id}`, { method: "DELETE" })
      if (!response.ok) {
        throw new Error(await response.text())
      }
      onTaskDelete(task.id)
      onClose()
      toastWithUndo("Task deleted", async () => {
        const restored = await undoDelete(task.id)
        onTaskRestore?.(restored)
      })
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Failed to delete task")
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-h-[92vh] max-w-[640px] gap-0 overflow-y-auto p-0">
        <DialogTitle className="sr-only">{task.content}</DialogTitle>
        <div className="flex h-full w-full flex-col space-y-4 bg-transparent p-6 text-card-foreground">
          <div className="flex items-start justify-between gap-4">
            <Input
              value={editableTask.content}
              onChange={(event) => handleFieldChange("content", event.target.value)}
              className="-ml-3 text-lg font-semibold border-none focus-visible:ring-1"
            />
            <div className="mt-1 flex flex-shrink-0 items-center gap-2">
              <Button variant="ghost" size="icon" onClick={() => void handleDelete()} className="text-muted-foreground">
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div role="tablist" aria-label="Task sections" className="flex gap-1 border-b">
            {(["details", "activity"] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`task-tab-${id}`}
                aria-selected={tab === id}
                aria-controls={`task-panel-${id}`}
                onClick={() => setTab(id)}
                className={`-mb-px border-b-2 px-3 py-1.5 text-sm font-medium outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring ${tab === id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}
              >
                {id === "details" ? "Details" : "Activity"}
              </button>
            ))}
          </div>

          {tab === "activity" ? (
            <div role="tabpanel" id="task-panel-activity" aria-labelledby="task-tab-activity" className="min-h-[12rem]">
              <TaskActivity taskId={task.id} refreshKey={activityVersion} />
            </div>
          ) : null}

          <div
            role="tabpanel"
            id="task-panel-details"
            aria-labelledby="task-tab-details"
            hidden={tab !== "details"}
            className="flex flex-col space-y-4"
          >
          <div className="rounded-xl border bg-muted/20 px-4 py-4 text-sm text-muted-foreground">
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="font-medium text-foreground">Notes</p>
                <p>{notePreview || "No notes yet."}</p>
              </div>
              <Button asChild variant="ghost" size="icon" className="shrink-0">
                <Link href={`/tasks/${task.id}`} aria-label="Open full editor">
                  <PenSquare className="h-4 w-4" />
                </Link>
              </Button>
            </div>
          </div>

          <TaskRelationsSection
            taskId={task.id}
            projectId={task.project_id}
            onOpenTask={(id) => void openRelatedTask(id)}
            onRelationsChanged={onRelationsChanged}
          />

          <div className="grid gap-4 rounded-lg border bg-muted/20 p-4 md:grid-cols-2">
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm font-medium">
                <CalendarClock className="h-4 w-4 text-muted-foreground" />
                Due date ({timezone})
              </label>
              <Input
                type="datetime-local"
                value={toDateTimeLocal(editableTask.due_date, timezone)}
                onChange={(event) => handleFieldChange("due_date", fromDateTimeLocal(event.target.value, timezone))}
              />
            </div>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Repeat className="h-4 w-4 text-muted-foreground" />
                Repeat rule
              </label>
              <Input
                placeholder="every week"
                value={editableTask.repeat_rule ?? formatRepeatRule(editableTask.repeat_after) ?? ""}
                onChange={(event) => handleFieldChange("repeat_rule", event.target.value || null)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">Start date</label>
              <Input
                type="datetime-local"
                value={toDateTimeLocal(editableTask.start_date, timezone)}
                onChange={(event) => handleFieldChange("start_date", fromDateTimeLocal(event.target.value, timezone))}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">End date</label>
              <Input
                type="datetime-local"
                value={toDateTimeLocal(editableTask.end_date, timezone)}
                onChange={(event) => handleFieldChange("end_date", fromDateTimeLocal(event.target.value, timezone))}
              />
            </div>
            <div className="space-y-3 md:col-span-2">
              <div className="flex items-center justify-between gap-4">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <Tags className="h-4 w-4 text-muted-foreground" />
                  Labels
                </label>
                <Link href="/settings/labels" className="text-xs font-medium text-blue-600 hover:text-blue-700">
                  Manage labels
                </Link>
              </div>

              {editableTask.labels?.length ? (
                <div className="flex flex-wrap gap-2">
                  {editableTask.labels.map((label) => (
                    <button
                      key={label.id}
                      type="button"
                      onClick={() => toggleLabel(label)}
                      className="rounded-full transition-opacity hover:opacity-80"
                    >
                      <LabelBadge label={label} />
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="flex gap-2">
                <Input
                  value={labelQuery}
                  onChange={(event) => setLabelQuery(event.target.value)}
                  placeholder="Search or create a label"
                />
                <Button type="button" variant="outline" onClick={() => void createLabel()} disabled={!canCreateLabel || labelsLoading}>
                  Create
                </Button>
              </div>

              <div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto">
                {filteredLabels.map((label) => {
                  const selected = editableTask.labels?.some((item) => item.id === label.id)
                  return (
                    <button
                      key={label.id}
                      type="button"
                      onClick={() => toggleLabel(label)}
                      className={`rounded-full border p-0.5 transition ${selected ? "border-blue-500 ring-2 ring-blue-500/20" : "border-border hover:border-blue-400/50"}`}
                    >
                      <LabelBadge label={label} />
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          </div>

          {error ? <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div> : null}

          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button onClick={() => void handleUpdate()} disabled={saving}>{saving ? "Saving..." : "Save Changes"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
