"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Pencil, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { FilterEditor } from "@/components/filter-editor"
import { ListView } from "@/components/project-views/list-view"
import { TableView } from "@/components/project-views/table-view"
import type { ProjectViewId, TaskPatch } from "@/components/project-views/types"
import { ViewSwitcher } from "@/components/project-views/view-switcher"
import { TaskDetails } from "@/components/task-details"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { fetchApiClient } from "@/lib/api-client"
import {
  createSavedFilter,
  deleteSavedFilter,
  describeCriteria,
  EMPTY_CRITERIA,
  normalizeCriteria,
  updateSavedFilter,
} from "@/lib/saved-filters"
import { isCompleted } from "@/lib/completed-tasks"
import { toastWithUndo, undoComplete, upsertTask } from "@/lib/undo"
import type { Label, Project, SavedFilter, SavedFilterCriteria, Task } from "@/lib/types"

const FILTER_VIEWS: ProjectViewId[] = ["list", "table"]

function parseIds(value: string | null) {
  if (!value) return []
  return value
    .split(",")
    .map((part) => Number(part))
    .filter((id) => Number.isInteger(id) && id > 0)
}

class NotFoundError extends Error {}

export function FilterClient({ filterId }: { filterId: number | null }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const isNew = filterId === null

  const [filter, setFilter] = useState<SavedFilter | null>(null)
  const [tasks, setTasks] = useState<Task[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [labels, setLabels] = useState<Label[]>([])
  const [loading, setLoading] = useState(!isNew)
  const [error, setError] = useState<string | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [editing, setEditing] = useState(isNew)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [view, setView] = useState<ProjectViewId>("list")
  const [selectedTask, setSelectedTask] = useState<Task | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState("")
  const [renameBusy, setRenameBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const tasksRef = useRef(tasks)
  tasksRef.current = tasks

  const criteria = useMemo(() => normalizeCriteria(filter?.filters), [filter])
  // The saved show_done is honoured on the client too, so a task completed here leaves a "hide done" view at once.
  const visibleTasks = useMemo(
    () => (criteria.show_done ? tasks : tasks.filter((task) => !isCompleted(task))),
    [criteria.show_done, tasks]
  )

  const prefill = useMemo<SavedFilterCriteria>(
    () => ({
      ...EMPTY_CRITERIA,
      search: searchParams.get("search") ?? "",
      label_ids: parseIds(searchParams.get("label_ids")),
      project_ids: parseIds(searchParams.get("project_ids")),
    }),
    [searchParams]
  )

  const load = useCallback(async () => {
    setLoading(!isNew)
    setError(null)
    setNotFound(false)
    try {
      const requests: Promise<Response>[] = [fetchApiClient("/v1/projects"), fetchApiClient("/v1/labels")]
      if (filterId !== null) {
        requests.push(fetchApiClient(`/v1/filters/${filterId}`), fetchApiClient(`/v1/filters/${filterId}/tasks`))
      }
      const [projectsResponse, labelsResponse, filterResponse, tasksResponse] = await Promise.all(requests)
      if (projectsResponse.ok) setProjects((await projectsResponse.json()) as Project[])
      if (labelsResponse.ok) setLabels((await labelsResponse.json()) as Label[])
      if (filterResponse) {
        if (filterResponse.status === 404) throw new NotFoundError()
        if (!filterResponse.ok) throw new Error("Could not load this filter")
        setFilter((await filterResponse.json()) as SavedFilter)
        if (!tasksResponse.ok) throw new Error("Could not load the tasks for this filter")
        setTasks((await tasksResponse.json()) as Task[])
      }
    } catch (loadError) {
      if (loadError instanceof NotFoundError) setNotFound(true)
      else setError(loadError instanceof Error ? loadError.message : "Could not load this filter")
    } finally {
      setLoading(false)
    }
  }, [filterId, isNew])

  useEffect(() => {
    void load()
  }, [load])

  const reloadTasks = async (id: number) => {
    const response = await fetchApiClient(`/v1/filters/${id}/tasks`)
    if (response.ok) setTasks((await response.json()) as Task[])
  }

  const handleSubmit = async (title: string, next: SavedFilterCriteria) => {
    setSaving(true)
    setSaveError(null)
    try {
      if (filterId === null) {
        const created = await createSavedFilter(title, next)
        toast.success(`Saved filter ${created.title}`)
        router.replace(`/filters/${created.id}`)
      } else {
        const updated = await updateSavedFilter(filterId, { filters: next })
        setFilter(updated)
        setEditing(false)
        await reloadTasks(filterId)
      }
    } catch (submitError) {
      setSaveError(submitError instanceof Error ? submitError.message : "Could not save the filter")
    } finally {
      setSaving(false)
    }
  }

  const commitRename = async () => {
    if (renameBusy || !filter) return
    const trimmed = renameValue.trim()
    if (!trimmed || trimmed === filter.title) {
      setRenaming(false)
      return
    }
    setRenameBusy(true)
    try {
      setFilter(await updateSavedFilter(filter.id, { title: trimmed }))
      setRenaming(false)
    } catch (renameError) {
      toast.error(renameError instanceof Error ? renameError.message : "Could not rename the filter")
    } finally {
      setRenameBusy(false)
    }
  }

  const handleDelete = async () => {
    if (!filter) return
    setDeleting(true)
    try {
      await deleteSavedFilter(filter.id)
      toast.success("Filter deleted")
      router.push("/overview")
    } catch (deleteError) {
      toast.error(deleteError instanceof Error ? deleteError.message : "Could not delete the filter")
      setDeleting(false)
      setConfirmDelete(false)
    }
  }

  const updateTask = useCallback(async (id: number, patch: TaskPatch) => {
    const previous = tasksRef.current.find((task) => task.id === id)
    if (!previous) return
    setTasks((prev) => prev.map((task) => (task.id === id ? { ...task, ...patch } : task)))
    try {
      const response = await fetchApiClient(`/v1/tasks/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      })
      if (!response.ok) throw new Error(await response.text())
      const saved = (await response.json()) as Task
      setTasks((prev) => prev.map((task) => (task.id === id ? saved : task)))
      if (patch.status !== undefined && patch.status !== previous.status) {
        toastWithUndo(patch.status === "completed" ? "Task completed" : "Task reopened", async () => {
          const restored = await undoComplete(id, previous.status)
          setTasks((prev) => prev.map((task) => (task.id === id ? restored : task)))
        })
      }
    } catch {
      setTasks((prev) => prev.map((task) => (task.id === id ? previous : task)))
      toast.error("Could not update the task. Your change was reverted.")
    }
  }, [])

  const pseudoProject = useMemo<Project>(
    () => ({
      id: filterId === null ? 0 : -filterId,
      name: filter?.title ?? "this filter",
      description: null,
      prompt: null,
      is_persistent: false,
      is_favorite: false,
      created_at: filter?.created_at ?? "",
      color: null,
      archived_at: null,
    }),
    [filter, filterId]
  )

  if (isNew) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">New saved filter</h1>
        <FilterEditor
          initialTitle=""
          initialCriteria={prefill}
          projects={projects}
          labels={labels}
          withTitle
          saving={saving}
          error={saveError}
          submitLabel="Create filter"
          onSubmit={(title, next) => void handleSubmit(title, next)}
          onCancel={() => router.back()}
        />
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-6 w-96 max-w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  if (notFound) {
    return (
      <div className="flex flex-col items-start gap-3 py-10">
        <h1 className="text-2xl font-semibold">Filter not found</h1>
        <p className="text-sm text-muted-foreground">It may have been deleted.</p>
        <Button asChild variant="outline">
          <Link href="/overview">Back to overview</Link>
        </Button>
      </div>
    )
  }

  if (error || !filter) {
    return (
      <div className="flex flex-col items-start gap-3 py-10" role="alert">
        <p className="text-sm text-destructive">{error ?? "Could not load this filter"}</p>
        <Button type="button" variant="outline" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    )
  }

  const chips = describeCriteria(criteria, labels, projects)
  const viewProps = {
    project: pseudoProject,
    tasks: visibleTasks,
    isFiltered: false,
    onResetFilters: () => undefined,
    onTaskUpdate: updateTask,
    onOpenTask: setSelectedTask,
  }

  return (
    <div className="flex flex-col gap-4">
      <TaskDetails
        key={selectedTask?.id ?? "empty-task"}
        task={selectedTask}
        isOpen={!!selectedTask}
        onClose={() => setSelectedTask(null)}
        onTaskUpdate={(updated) => setTasks((prev) => prev.map((task) => (task.id === updated.id ? updated : task)))}
        onTaskDelete={(id) => setTasks((prev) => prev.filter((task) => task.id !== id))}
        onTaskRestore={(restored) => setTasks((prev) => upsertTask(prev, restored))}
      />

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {renaming ? (
          <Input
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            onBlur={() => void commitRename()}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                void commitRename()
              } else if (event.key === "Escape") {
                event.preventDefault()
                setRenaming(false)
              }
            }}
            disabled={renameBusy}
            aria-label="Filter title"
            autoFocus
            className="h-11 max-w-md text-2xl font-semibold"
          />
        ) : (
          <h1 className="min-w-0 truncate text-3xl font-semibold tracking-tight text-foreground">{filter.title}</h1>
        )}
        {renaming ? null : (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Rename filter"
            className="h-8 w-8 text-muted-foreground"
            onClick={() => {
              setRenameValue(filter.title)
              setRenaming(true)
            }}
          >
            <Pencil className="h-4 w-4" />
          </Button>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-2"
            onClick={() => {
              setSaveError(null)
              setEditing((value) => !value)
            }}
          >
            <Pencil className="h-4 w-4" />
            {editing ? "Close editor" : "Edit"}
          </Button>
          <Button type="button" variant="outline" size="sm" className="gap-2 text-destructive" onClick={() => setConfirmDelete(true)}>
            <Trash2 className="h-4 w-4" />
            Delete
          </Button>
        </div>
      </div>

      {editing ? (
        <FilterEditor
          initialTitle={filter.title}
          initialCriteria={criteria}
          projects={projects}
          labels={labels}
          withTitle={false}
          saving={saving}
          error={saveError}
          submitLabel="Save changes"
          onSubmit={(title, next) => void handleSubmit(title, next)}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <ul className="flex flex-wrap gap-1.5" aria-label="Filter criteria">
          {chips.length === 0 ? (
            <li className="text-sm text-muted-foreground">No criteria: every task is included.</li>
          ) : (
            chips.map((chip) => (
              <li key={chip} className="rounded-full border bg-muted/50 px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                {chip}
              </li>
            ))
          )}
        </ul>
      )}

      <div className="flex w-full items-center justify-between gap-2">
        <ViewSwitcher value={view} onChange={setView} views={FILTER_VIEWS} />
        <p className="text-sm text-muted-foreground">
          {visibleTasks.length} {visibleTasks.length === 1 ? "task" : "tasks"}
        </p>
      </div>

      <div role="tabpanel" aria-labelledby={`project-view-tab-${view}`} className="min-w-0">
        {view === "list" ? <ListView {...viewProps} /> : null}
        {view === "table" ? <TableView {...viewProps} /> : null}
      </div>

      <Dialog open={confirmDelete} onOpenChange={(open) => (deleting ? undefined : setConfirmDelete(open))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete filter</DialogTitle>
            <DialogDescription>
              Delete {filter.title}? Your tasks are not affected, only this saved view is removed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={deleting} onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={deleting} onClick={() => void handleDelete()}>
              {deleting ? "Deleting..." : "Delete filter"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
