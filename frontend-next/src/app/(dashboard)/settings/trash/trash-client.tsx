"use client"

import { useRouter } from "next/navigation"
import { useCallback, useEffect, useState } from "react"
import { RotateCcw, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { fetchApiClient } from "@/lib/api-client"
import { daysUntilPurge, formatRelativeTime } from "@/lib/relative-time"
import type { Project, Task } from "@/lib/types"

type Confirm = { kind: "one"; task: Task } | { kind: "all" } | null

export function TrashClient() {
  const router = useRouter()
  const [tasks, setTasks] = useState<Task[] | null>(null)
  const [projectNames, setProjectNames] = useState<Map<number, string>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [busyIds, setBusyIds] = useState<Set<number>>(new Set())
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [confirming, setConfirming] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    setTasks(null)
    try {
      const [trashResponse, projectsResponse] = await Promise.all([
        fetchApiClient("/v1/trash"),
        fetchApiClient("/v1/projects"),
      ])
      if (!trashResponse.ok) {
        throw new Error((await trashResponse.text()) || "Could not load trash")
      }
      setTasks((await trashResponse.json()) as Task[])
      if (projectsResponse.ok) {
        const projects = (await projectsResponse.json()) as Project[]
        setProjectNames(new Map(projects.map((project) => [project.id, project.name])))
      }
    } catch (loadError) {
      setError(loadError instanceof Error && loadError.message ? loadError.message : "Could not load trash")
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const setBusy = (id: number, busy: boolean) => {
    setBusyIds((current) => {
      const next = new Set(current)
      if (busy) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const restore = async (task: Task) => {
    setBusy(task.id, true)
    try {
      const response = await fetchApiClient(`/v1/tasks/${task.id}/restore`, { method: "POST" })
      if (!response.ok) {
        throw new Error(await response.text())
      }
      setTasks((current) => current?.filter((item) => item.id !== task.id) ?? current)
      toast("Task restored", {
        action: { label: "Open", onClick: () => router.push(`/tasks/${task.id}`) },
      })
    } catch {
      toast.error("Could not restore the task")
    } finally {
      setBusy(task.id, false)
    }
  }

  const runConfirm = async () => {
    if (!confirm) return
    setConfirming(true)
    try {
      if (confirm.kind === "one") {
        const response = await fetchApiClient(`/v1/trash/${confirm.task.id}`, { method: "DELETE" })
        if (!response.ok) {
          throw new Error(await response.text())
        }
        const removedId = confirm.task.id
        setTasks((current) => current?.filter((item) => item.id !== removedId) ?? current)
        toast.success("Task deleted permanently")
      } else {
        const response = await fetchApiClient("/v1/trash", { method: "DELETE" })
        if (!response.ok) {
          throw new Error(await response.text())
        }
        const result = (await response.json()) as { deleted: number }
        setTasks([])
        toast.success(`Deleted ${result.deleted} task${result.deleted === 1 ? "" : "s"} permanently`)
      }
      setConfirm(null)
    } catch {
      toast.error(confirm.kind === "one" ? "Could not delete the task" : "Could not empty the trash")
    } finally {
      setConfirming(false)
    }
  }

  const count = tasks?.length ?? 0

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Trash</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Deleted tasks stay here for 30 days before they are removed for good.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={count === 0}
          onClick={() => setConfirm({ kind: "all" })}
        >
          <Trash2 className="h-4 w-4" />
          Empty trash
        </Button>
      </div>

      {error ? (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-4 text-sm text-destructive">
          <p>{error}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      ) : tasks === null ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading trash">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-16 w-full rounded-lg" />
          ))}
        </div>
      ) : tasks.length === 0 ? (
        <div className="rounded-lg border border-dashed py-14 text-center text-sm text-muted-foreground">
          <Trash2 className="mx-auto mb-3 h-8 w-8 opacity-30" />
          <p className="font-medium text-foreground">Trash is empty</p>
        </div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {tasks.map((task) => {
            const busy = busyIds.has(task.id)
            const deletedAt = task.deleted_at ?? null
            const days = deletedAt ? daysUntilPurge(deletedAt) : null
            return (
              <li key={task.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate text-sm font-medium">{task.content}</p>
                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span>{task.project_id ? projectNames.get(task.project_id) ?? "Project" : "Inbox"}</span>
                    {deletedAt ? <span>Deleted {formatRelativeTime(deletedAt)}</span> : null}
                    {days !== null ? (
                      <span>
                        {days === 0 ? "Deletes today" : `Deletes in ${days} day${days === 1 ? "" : "s"}`}
                      </span>
                    ) : null}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void restore(task)}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restore
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    className="text-destructive hover:text-destructive"
                    onClick={() => setConfirm({ kind: "one", task })}
                  >
                    Delete forever
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <Dialog open={confirm !== null} onOpenChange={(open) => (open ? undefined : setConfirm(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirm?.kind === "all" ? "Empty trash?" : "Delete forever?"}</DialogTitle>
            <DialogDescription>
              {confirm?.kind === "all"
                ? `This permanently deletes ${count} task${count === 1 ? "" : "s"}. This cannot be undone.`
                : confirm?.kind === "one"
                  ? `"${confirm.task.content}" will be permanently deleted. This cannot be undone.`
                  : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={confirming} onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={confirming} onClick={() => void runConfirm()}>
              {confirming ? "Deleting..." : confirm?.kind === "all" ? "Empty trash" : "Delete forever"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
