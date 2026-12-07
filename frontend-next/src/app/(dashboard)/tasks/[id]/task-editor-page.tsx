"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import { ArrowLeft, Bell, BellOff, CalendarClock, Loader2, Repeat, Save, Tags, Trash2 } from "lucide-react"

import { TaskRelationsSection } from "@/components/task-relations"
import { TaskNotesEditor } from "@/components/tasks/task-notes-editor"
import { useUserPreferences } from "@/components/user-preferences-provider"
import { LabelBadge } from "@/components/label-badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { fetchApiClient } from "@/lib/api-client"
import { deleteTaskWithUndo } from "@/lib/undo"
import { formatRepeatRule } from "@/lib/task-schedule"
import { fromDateTimeLocal, formatDateInTimeZone, toDateTimeLocal } from "@/lib/timezone"
import type { Label, Task, TaskReminder } from "@/lib/types"

interface TaskEditorPageProps {
  initialTask: Task
  projectName: string
}

const LABEL_COLORS = ["#2563eb", "#0891b2", "#16a34a", "#d97706", "#dc2626", "#7c3aed", "#db2777"]

function getRandomLabelColor() {
  return LABEL_COLORS[Math.floor(Math.random() * LABEL_COLORS.length)]
}

export function TaskEditorPage({ initialTask, projectName }: TaskEditorPageProps) {
  const { timezone } = useUserPreferences()
  const router = useRouter()
  const [mounted, setMounted] = useState(false)
  const [task, setTask] = useState<Task>(initialTask)
  const [baselineTask, setBaselineTask] = useState<Task>(initialTask)
  const [availableLabels, setAvailableLabels] = useState<Label[]>(initialTask.labels ?? [])
  const [labelQuery, setLabelQuery] = useState("")
  const [newReminder, setNewReminder] = useState("")
  const [saving, setSaving] = useState(false)
  const [subscriptionSaving, setSubscriptionSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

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

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    const loadLabels = async () => {
      const response = await fetchApiClient("/v1/labels")
      if (!response.ok) {
        return
      }

      setAvailableLabels((await response.json()) as Label[])
    }

    void loadLabels()
  }, [])

  if (!mounted) {
    return (
      <div className="space-y-6 pb-10">
        <div className="rounded-3xl border bg-gradient-to-br from-slate-50 via-white to-amber-50 p-5 shadow-sm dark:from-slate-950 dark:via-background dark:to-slate-900 sm:p-6">
          <div className="h-6 w-32 rounded bg-muted/60" />
          <div className="mt-4 h-10 w-2/3 rounded bg-muted/60" />
        </div>
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1.65fr)_minmax(320px,1fr)]">
          <div className="min-h-[320px] rounded-3xl border bg-card" />
          <div className="space-y-6">
            <div className="min-h-[260px] rounded-3xl border bg-card" />
            <div className="min-h-[220px] rounded-3xl border bg-card" />
            <div className="min-h-[180px] rounded-3xl border bg-card" />
          </div>
        </div>
      </div>
    )
  }

  const setField = <K extends keyof Task>(field: K, value: Task[K]) => {
    setTask((current) => ({ ...current, [field]: value }))
  }

  const toggleLabel = (label: Label) => {
    setTask((current) => {
      const labels = current.labels ?? []
      const hasLabel = labels.some((item) => item.id === label.id)

      return {
        ...current,
        labels: hasLabel ? labels.filter((item) => item.id !== label.id) : [...labels, label],
      }
    })
  }

  const addReminder = () => {
    const reminder = fromDateTimeLocal(newReminder, timezone)
    if (!reminder) {
      return
    }

    setTask((current) => ({
      ...current,
      reminders: [
        ...(current.reminders ?? []),
        {
          id: -Date.now(),
          task_id: current.id,
          reminder,
          relative_period: null,
          relative_to: null,
        },
      ],
    }))
    setNewReminder("")
  }

  const removeReminder = (reminderId: number) => {
    setTask((current) => ({
      ...current,
      reminders: (current.reminders ?? []).filter((reminder) => reminder.id !== reminderId),
    }))
  }

  const createLabel = async () => {
    const title = labelQuery.trim()
    if (!title) {
      return
    }

    setError(null)

    const response = await fetchApiClient("/v1/labels", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, hex_color: getRandomLabelColor() }),
    })

    if (!response.ok) {
      setError(await response.text())
      return
    }

    const label = (await response.json()) as Label
    setAvailableLabels((current) => {
      const next = [...current, label]
      return next
    })
    setTask((current) => ({ ...current, labels: [...(current.labels ?? []), label] }))
    setLabelQuery("")
  }

  const syncLabels = async (originalTask: Task, nextTask: Task) => {
    const originalIds = new Set((originalTask.labels ?? []).map((label) => label.id))
    const nextIds = new Set((nextTask.labels ?? []).map((label) => label.id))

    for (const label of originalTask.labels ?? []) {
      if (!nextIds.has(label.id)) {
        const response = await fetchApiClient(`/v1/tasks/${nextTask.id}/labels/${label.id}`, { method: "DELETE" })
        if (!response.ok) {
          throw new Error(await response.text())
        }
      }
    }

    for (const label of nextTask.labels ?? []) {
      if (!originalIds.has(label.id)) {
        const response = await fetchApiClient(`/v1/tasks/${nextTask.id}/labels?label_id=${label.id}`, { method: "POST" })
        if (!response.ok) {
          throw new Error(await response.text())
        }
      }
    }
  }

  const syncReminders = async (originalTask: Task, nextTask: Task) => {
    const originalById = new Map((originalTask.reminders ?? []).map((reminder) => [reminder.id, reminder]))
    const nextReminders = nextTask.reminders ?? []
    const nextIds = new Set(nextReminders.filter((reminder) => reminder.id > 0).map((reminder) => reminder.id))

    for (const reminder of originalTask.reminders ?? []) {
      if (!nextIds.has(reminder.id)) {
        const response = await fetchApiClient(`/v1/reminders/${reminder.id}`, { method: "DELETE" })
        if (!response.ok) {
          throw new Error(await response.text())
        }
      }
    }

    for (const reminder of nextReminders) {
      if (reminder.id < 0 || !originalById.has(reminder.id)) {
        const response = await fetchApiClient(`/v1/tasks/${nextTask.id}/reminders`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reminder: reminder.reminder,
            relative_period: reminder.relative_period,
            relative_to: reminder.relative_to,
          }),
        })

        if (!response.ok) {
          throw new Error(await response.text())
        }
      }
    }
  }

  const refreshTask = async () => {
    const response = await fetchApiClient(`/v1/tasks/${task.id}`)
    if (!response.ok) {
      throw new Error(await response.text())
    }

    return (await response.json()) as Task
  }

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    setMessage(null)

    try {
      const response = await fetchApiClient(`/v1/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: task.content,
          description: task.description ?? null,
          priority: task.priority,
          due_date: task.due_date ?? null,
          repeat_rule: task.repeat_rule ?? null,
          start_date: task.start_date ?? null,
          end_date: task.end_date ?? null,
        }),
      })

      if (!response.ok) {
        throw new Error(await response.text())
      }

      try {
        await syncLabels(baselineTask, task)
        await syncReminders(baselineTask, task)
        const refreshed = await refreshTask()
        setTask(refreshed)
        setBaselineTask(refreshed)
        setMessage("Task saved.")
      } catch (syncError) {
        const refreshed = await refreshTask()
        setTask(refreshed)
        setBaselineTask(refreshed)
        setError(syncError instanceof Error ? `Task saved, but some labels or reminders could not be synced: ${syncError.message}` : "Task saved, but some labels or reminders could not be synced.")
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save task")
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    setDeleting(true)
    setError(null)
    try {
      await deleteTaskWithUndo(task.id, () => router.push(`/tasks/${task.id}`))
      router.push(task.project_id ? `/projects/${task.project_id}` : "/overview")
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Failed to delete task")
      setDeleting(false)
    }
  }

  const toggleSubscription = async () => {
    setSubscriptionSaving(true)
    setError(null)

    try {
      const response = await fetchApiClient(`/v1/tasks/${task.id}/subscription`, {
        method: task.is_subscribed ? "DELETE" : "POST",
      })

      if (!response.ok) {
        throw new Error(await response.text())
      }

      setTask((current) => ({ ...current, is_subscribed: !current.is_subscribed }))
    } catch (subscriptionError) {
      setError(subscriptionError instanceof Error ? subscriptionError.message : "Failed to update subscription")
    } finally {
      setSubscriptionSaving(false)
    }
  }

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col gap-4 rounded-3xl border bg-gradient-to-br from-slate-50 via-white to-amber-50 p-5 shadow-sm dark:from-slate-950 dark:via-background dark:to-slate-900 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-2">
            <Link href="/overview" className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground">
              <ArrowLeft className="h-4 w-4" />
              Back to overview
            </Link>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span className="rounded-full border bg-background/80 px-2.5 py-1">{projectName}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={task.is_subscribed ? "Unsubscribe from task" : "Subscribe to task"}
              title={task.is_subscribed ? "Unsubscribe from task" : "Subscribe to task"}
              onClick={() => void toggleSubscription()}
              disabled={subscriptionSaving}
            >
              {subscriptionSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : task.is_subscribed ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Delete task"
              title="Delete task"
              onClick={() => void handleDelete()}
              disabled={deleting}
              className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            >
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            </Button>
            <Button
              type="button"
              size="icon"
              aria-label="Save task"
              title="Save task"
              onClick={() => void handleSave()}
              disabled={saving}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            </Button>
          </div>
        </div>

        <div className="space-y-3">
          <Input
            value={task.content}
            onChange={(event) => setField("content", event.target.value)}
            className="h-auto border-none bg-transparent px-0 text-3xl font-semibold shadow-none focus-visible:ring-0"
          />
        </div>
      </div>

      {error ? <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">{error}</div> : null}
      {message ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">{message}</div> : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.65fr)_minmax(320px,1fr)]">
        <Card className="rounded-3xl border-0 shadow-sm ring-1 ring-black/5 dark:ring-white/10">
          <CardHeader>
            <CardTitle>Notes</CardTitle>
          </CardHeader>
          <CardContent>
            <TaskNotesEditor value={task.description ?? ""} onChange={(value) => setField("description", value)} />
          </CardContent>
        </Card>

        <div className="xl:col-start-1">
          <TaskRelationsSection
            taskId={task.id}
            projectId={task.project_id}
            onOpenTask={(id) => router.push(`/tasks/${id}`)}
          />
        </div>

        <div className="space-y-6">
          <Card className="rounded-3xl shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarClock className="h-4 w-4 text-blue-600" />
                Schedule
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium">Priority</label>
                <Select value={task.priority ? String(task.priority) : "none"} onValueChange={(value) => setField("priority", value === "none" ? null : Number(value))}>
                  <SelectTrigger className="h-10 w-full rounded-xl px-3">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No priority</SelectItem>
                    <SelectItem value="1">P1 - Low</SelectItem>
                    <SelectItem value="2">P2 - Normal</SelectItem>
                    <SelectItem value="3">P3 - Important</SelectItem>
                    <SelectItem value="4">P4 - High</SelectItem>
                    <SelectItem value="5">P5 - Critical</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">Due date ({timezone})</label>
                <Input type="datetime-local" value={toDateTimeLocal(task.due_date, timezone)} onChange={(event) => setField("due_date", fromDateTimeLocal(event.target.value, timezone))} />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-sm font-medium">Start date</label>
                  <Input type="datetime-local" value={toDateTimeLocal(task.start_date ?? null, timezone)} onChange={(event) => setField("start_date", fromDateTimeLocal(event.target.value, timezone))} />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium">End date</label>
                  <Input type="datetime-local" value={toDateTimeLocal(task.end_date ?? null, timezone)} onChange={(event) => setField("end_date", fromDateTimeLocal(event.target.value, timezone))} />
                </div>
              </div>

              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <Repeat className="h-4 w-4 text-violet-600" />
                  Repeat rule
                </label>
                <Input
                  placeholder="every week"
                  value={task.repeat_rule ?? formatRepeatRule(task.repeat_after) ?? ""}
                  onChange={(event) => setField("repeat_rule", event.target.value || null)}
                />
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-3xl shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Tags className="h-4 w-4 text-amber-600" />
                Labels
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {(task.labels ?? []).map((label) => (
                  <button key={label.id} type="button" onClick={() => toggleLabel(label)} className="rounded-full transition-opacity hover:opacity-80">
                    <LabelBadge label={label} />
                  </button>
                ))}
                {(task.labels ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No labels on this task yet.</p> : null}
              </div>

              <div className="flex gap-2">
                <Input value={labelQuery} onChange={(event) => setLabelQuery(event.target.value)} placeholder="Search or create a label" />
                <Button type="button" variant="outline" onClick={() => void createLabel()} disabled={!canCreateLabel}>
                  Create
                </Button>
              </div>

              <div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto">
                {filteredLabels.map((label) => {
                  const selected = (task.labels ?? []).some((item) => item.id === label.id)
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
            </CardContent>
          </Card>

          <Card className="rounded-3xl shadow-sm">
            <CardHeader>
              <CardTitle className="text-base">Reminders</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input type="datetime-local" value={newReminder} onChange={(event) => setNewReminder(event.target.value)} />
                <Button type="button" variant="outline" onClick={addReminder}>
                  Add reminder
                </Button>
              </div>

              <div className="space-y-2">
                {(task.reminders ?? []).map((reminder: TaskReminder) => (
                  <div key={reminder.id} className="flex items-center justify-between gap-3 rounded-2xl border bg-muted/20 px-3 py-2">
                    <div>
                      <p className="text-sm font-medium">{formatDateInTimeZone(reminder.reminder, timezone)}</p>
                    </div>
                    <Button type="button" variant="ghost" size="sm" onClick={() => removeReminder(reminder.id)}>
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
