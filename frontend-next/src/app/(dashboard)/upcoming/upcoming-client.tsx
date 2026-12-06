"use client"

import { useEffect, useMemo, useState } from "react"
import { CalendarClock, Repeat } from "lucide-react"

import { TaskDetails } from "@/components/task-details"
import { TaskRow } from "@/components/task-row"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { fetchApiClient } from "@/lib/api-client"
import { toastWithUndo, undoComplete, upsertTask } from "@/lib/undo"
import { formatDateKeyLabel, getDateKeyInTimeZone, getTodayDateKey } from "@/lib/timezone"
import { TASK_SYNCED_EVENT, seedTaskSnapshots } from "@/lib/offline-queue"
import { reconcileSyncedTask, type TaskSyncDetail } from "@/lib/offline-queue-core"
import type { Project, Task } from "@/lib/types"

interface UpcomingClientProps {
  initialTasks: Task[]
  initialProjects: Project[]
  timezone: string
}

export function UpcomingClient({ initialTasks, initialProjects, timezone }: UpcomingClientProps) {
  const [tasks, setTasks] = useState(initialTasks)
  const [selectedTask, setSelectedTask] = useState<Task | null>(null)

  useEffect(() => {
    void seedTaskSnapshots(initialTasks)
    // once per mount: the server-rendered list is the baseline for offline preconditions
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onSynced = (event: Event) => {
    setTasks((current) => reconcileSyncedTask(current, (event as CustomEvent<TaskSyncDetail>).detail))
    }
    window.addEventListener(TASK_SYNCED_EVENT, onSynced)
    return () => window.removeEventListener(TASK_SYNCED_EVENT, onSynced)
  }, [])

  const projectNames = useMemo(
    () => new Map(initialProjects.map((project) => [project.id, project.name])),
    [initialProjects],
  )

  const scheduledSections = useMemo(() => {
    const todayKey = getTodayDateKey(timezone)
    const buckets = new Map<string, Task[]>()
    const recurringWithoutDate: Task[] = []

    for (const task of tasks) {
      if (task.status === "completed") {
        continue
      }

      const anchor = task.due_date ?? task.start_date ?? task.end_date
      const dateKey = getDateKeyInTimeZone(anchor, timezone)

      if (dateKey) {
        const bucket = buckets.get(dateKey) ?? []
        bucket.push(task)
        buckets.set(dateKey, bucket)
      } else if (task.repeat_after) {
        recurringWithoutDate.push(task)
      }
    }

    const datedSections = [...buckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, sectionTasks]) => ({
        key: dateKey,
        title: dateKey === todayKey ? `Today - ${formatDateKeyLabel(dateKey, timezone)}` : formatDateKeyLabel(dateKey, timezone),
        tasks: sectionTasks,
      }))

    if (recurringWithoutDate.length > 0) {
      datedSections.push({
        key: "recurring",
        title: "Recurring Without Date",
        tasks: recurringWithoutDate,
      })
    }

    return datedSections
  }, [tasks, timezone])

  const handleTaskUpdate = (updatedTask: Task) => {
    setTasks((current) => current.map((task) => (task.id === updatedTask.id ? updatedTask : task)))
    setSelectedTask(updatedTask)
  }

  const handleTaskDelete = (taskId: number) => {
    setTasks((current) => current.filter((task) => task.id !== taskId))
    setSelectedTask(null)
  }

  const handleTaskRestore = (restored: Task) => {
    setTasks((current) => upsertTask(current, restored))
  }

  const handleTaskCheck = async (taskId: number, checked: boolean) => {
    const previous = tasks.find((task) => task.id === taskId)
    const status: Task["status"] = checked ? "completed" : "pending"
    setTasks((current) => current.map((task) => (task.id === taskId ? { ...task, status } : task)))
    const response = await fetchApiClient(`/v1/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    })
    if (!response.ok || !previous) return
    toastWithUndo(checked ? "Task completed" : "Task reopened", async () => {
      const restored = await undoComplete(taskId, previous.status)
      setTasks((current) => current.map((task) => (task.id === taskId ? restored : task)))
    })
  }

  const handleFavorite = async (taskId: number, isFavorite: boolean) => {
    setTasks((current) => current.map((task) => (task.id === taskId ? { ...task, is_favorite: isFavorite } : task)))
    await fetchApiClient(`/v1/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_favorite: isFavorite }),
    })
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold tracking-tight">Upcoming</h1>
          <p className="text-sm text-muted-foreground">Scheduled tasks grouped in your timezone: {timezone}</p>
        </div>
        <div className="rounded-full border bg-muted/30 px-3 py-1 text-xs text-muted-foreground">
          {scheduledSections.reduce((count, section) => count + section.tasks.length, 0)} scheduled tasks
        </div>
      </div>

      <TaskDetails
        key={selectedTask?.id ?? "empty-task"}
        task={selectedTask}
        isOpen={!!selectedTask}
        onClose={() => setSelectedTask(null)}
        onTaskUpdate={handleTaskUpdate}
        onTaskDelete={handleTaskDelete}
        onTaskRestore={handleTaskRestore}
      />

      {scheduledSections.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-16 text-center text-muted-foreground">
            <CalendarClock className="h-10 w-10 opacity-50" />
            <div>
              <p className="font-medium text-foreground">No scheduled tasks yet</p>
              <p className="text-sm">Add a due date, start date, or recurring rule to see tasks here.</p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {scheduledSections.map((section) => (
        <Card key={section.key} className="overflow-hidden">
          <CardHeader className="border-b bg-muted/20 py-4">
            <CardTitle className="flex items-center gap-2 text-base">
              {section.key === "recurring" ? <Repeat className="h-4 w-4 text-violet-600" /> : <CalendarClock className="h-4 w-4 text-blue-600" />}
              {section.title}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-2">
            <div className="flex flex-col gap-0.5">
              {section.tasks.map((task) => (
                <div key={task.id}>
                  <TaskRow
                    taskId={task.id}
                    title={task.content}
                    projectName={task.project_id ? projectNames.get(task.project_id) ?? null : "Inbox"}
                    isFavorite={task.is_favorite}
                     dueDateStr={task.due_date ?? task.start_date ?? task.end_date ?? null}
                     isRecurring={!!task.repeat_after}
                     labels={task.labels}
                     editHref={`/tasks/${task.id}`}
                     checked={task.status === "completed"}
                    onClick={() => setSelectedTask(task)}
                    onCheckedChange={(checked) => handleTaskCheck(task.id, checked)}
                    onFavorite={(favorite) => handleFavorite(task.id, favorite)}
                  />
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
