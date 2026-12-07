"use client"

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import { FiltersPopover, DEFAULT_TASK_FILTERS, applyTaskFilters, countActiveFilters, type TaskFilters } from "@/components/project-views/filters-popover"
import { GanttView } from "@/components/project-views/gantt-view"
import { KanbanView } from "@/components/project-views/kanban-view"
import { ListView } from "@/components/project-views/list-view"
import { TableView } from "@/components/project-views/table-view"
import { TASK_SYNCED_EVENT, seedTaskSnapshots } from "@/lib/offline-queue"
import { reconcileSyncedTask, type TaskSyncDetail } from "@/lib/offline-queue-core"
import type { SelectionProps, TaskPatch } from "@/components/project-views/types"
import { useProjectView } from "@/components/project-views/use-project-view"
import { ViewSwitcher } from "@/components/project-views/view-switcher"
import { BulkActionBar, type BulkAction } from "@/components/bulk-action-bar"
import { TaskDetails } from "@/components/task-details"
import { ProjectMenu } from "@/components/project-menu"
import { TaskInput } from "@/components/task-input"
import { Input } from "@/components/ui/input"
import { patchProject } from "@/lib/project-api"
import { Card, CardContent } from "@/components/ui/card"
import { fetchApiClient } from "@/lib/api-client"
import { toastWithUndo, undoComplete, undoDelete, undoPatch, upsertTask } from "@/lib/undo"
import type { Label, Project, Task } from "@/lib/types"

interface BulkResult {
    updated: Task[]
    failed: { id: number; detail: string }[]
}

const BULK_FIELDS: Partial<Record<BulkAction, "project_id" | "priority" | "due_date">> = {
    move_project: "project_id",
    set_priority: "priority",
    set_due: "due_date",
}

function plural(count: number, noun: string) {
    return `${count} ${noun}${count === 1 ? "" : "s"}`
}

async function postBulk(ids: number[], action: BulkAction, value?: number | string | null): Promise<BulkResult> {
    const body: Record<string, unknown> = { task_ids: ids, action }
    if (value !== undefined) body.value = value
    const response = await fetchApiClient("/v1/tasks/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    })
    if (!response.ok) {
        throw new Error(await response.text())
    }
    return (await response.json()) as BulkResult
}

interface ProjectClientProps {
    initialProject: Project
    initialTasks: Task[]
}

function ProjectClientInner({ initialProject, initialTasks = [] }: ProjectClientProps) {
    const [project, setProject] = useState(initialProject)
    const [renaming, setRenaming] = useState(false)
    const [renameValue, setRenameValue] = useState("")
    const [renameBusy, setRenameBusy] = useState(false)
    const renameInputRef = useRef<HTMLInputElement | null>(null)
    // True once the user has pressed a key or clicked since rename began; earlier blurs come from focus restore.
    const renameEngagedRef = useRef(false)
    const [tasks, setTasks] = useState(initialTasks)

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
    const [filters, setFilters] = useState<TaskFilters>(DEFAULT_TASK_FILTERS)
    const [selectedTask, setSelectedTask] = useState<Task | null>(null)
    const { view, setView } = useProjectView(project.id)
    const [rawSelected, setRawSelected] = useState<Set<number>>(() => new Set())
    const [bulkBusy, setBulkBusy] = useState(false)
    const [projectOptions, setProjectOptions] = useState<Project[]>([])
    const [labelOptions, setLabelOptions] = useState<Label[]>([])
    const anchorRef = useRef<number | null>(null)
    const optionsLoadedRef = useRef(false)

    const tasksRef = useRef(tasks)
    tasksRef.current = tasks

    // Completed tasks are handled per view: a collapsed section in List, the "Show completed" control in Table and Gantt.
    const filteredTasks = useMemo(() => applyTaskFilters(tasks, { ...filters, showDone: true }), [tasks, filters])

    const clearSelection = useCallback(() => {
        anchorRef.current = null
        setRawSelected(prev => (prev.size === 0 ? prev : new Set()))
    }, [])

    const changeFilters = useCallback((next: TaskFilters) => {
        clearSelection()
        setFilters(next)
    }, [clearSelection])

    const changeView = useCallback((next: Parameters<typeof setView>[0]) => {
        clearSelection()
        setView(next)
    }, [clearSelection, setView])

    const resetFilters = useCallback(() => changeFilters(DEFAULT_TASK_FILTERS), [changeFilters])

    const selectedIds = useMemo(() => {
        const present = new Set(tasks.map(t => t.id))
        return new Set([...rawSelected].filter(id => present.has(id)))
    }, [rawSelected, tasks])

    useEffect(() => {
        if (!renaming) return
        renameEngagedRef.current = false
        const engage = () => { renameEngagedRef.current = true }
        document.addEventListener("pointerdown", engage, true)
        document.addEventListener("keydown", engage, true)
        return () => {
            document.removeEventListener("pointerdown", engage, true)
            document.removeEventListener("keydown", engage, true)
        }
    }, [renaming])

    const startRename = () => {
        // ProjectMenu calls this after the menu has fully closed, so no focus restore is pending.
        setRenameValue(project.name)
        setRenaming(true)
    }

    const commitRename = async () => {
        if (renameBusy) return
        const trimmed = renameValue.trim()
        if (!trimmed || trimmed === project.name) {
            setRenaming(false)
            return
        }
        setRenameBusy(true)
        try {
            setProject(await patchProject(project.id, { name: trimmed }))
            setRenaming(false)
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not rename the project")
        } finally {
            setRenameBusy(false)
        }
    }

    const handleTaskAdd = (newTask: Task) => {
        setTasks(prev => [newTask, ...prev])
    }

    const handleTaskUpdate = (updatedTask: Task) => {
        setTasks(prev => prev.map(t => t.id === updatedTask.id ? updatedTask : t))
    }

    const handleTaskDelete = (taskId: number) => {
        setTasks(prev => prev.filter(t => t.id !== taskId))
    }

    const mergeTasks = useCallback((incoming: Task[]) => {
        setTasks(prev => {
            let next = prev
            for (const task of incoming) {
                if (task.deleted_at || task.project_id !== project.id) {
                    next = next.filter(t => t.id !== task.id)
                } else {
                    next = upsertTask(next, task)
                }
            }
            return next
        })
    }, [project.id])

    const handleTaskRestore = (restored: Task) => mergeTasks([restored])

    const refreshRelatedTasks = useCallback(async (ids: number[]) => {
        const settled = await Promise.allSettled(
            [...new Set(ids)].map(async id => {
                const response = await fetchApiClient(`/v1/tasks/${id}`)
                if (!response.ok) throw new Error(await response.text())
                return (await response.json()) as Task
            })
        )
        mergeTasks(settled.flatMap(item => (item.status === "fulfilled" ? [item.value] : [])))
    }, [mergeTasks])

    const updateTask = useCallback(async (id: number, patch: TaskPatch) => {
        const previous = tasksRef.current.find(t => t.id === id)
        if (!previous) return

        const keys = Object.keys(patch) as (keyof TaskPatch)[]
        setTasks(prev => prev.map(t => t.id === id ? { ...t, ...patch } : t))

        try {
            const response = await fetchApiClient(`/v1/tasks/${id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(patch),
            })
            if (!response.ok) {
                throw new Error(await response.text())
            }
            const saved = (await response.json()) as Task
            setTasks(prev => prev.map(t => t.id === id ? saved : t))
            // A subtask's status feeds its parent's progress chip.
            if (patch.status !== undefined && saved.parent_id != null) void refreshRelatedTasks([saved.parent_id])

            if (patch.status !== undefined && patch.status !== previous.status) {
                toastWithUndo(patch.status === "completed" ? "Task completed" : "Task reopened", async () => {
                    const restored = await undoComplete(id, previous.status)
                    setTasks(prev => prev.map(t => t.id === id ? restored : t))
                })
            } else if (keys.some(key => key === "start_date" || key === "end_date" || key === "due_date")) {
                const scheduleKeys = keys.filter(key => key === "start_date" || key === "end_date" || key === "due_date")
                const original: Record<string, unknown> = {}
                for (const key of scheduleKeys) original[key] = previous[key] ?? null
                toastWithUndo("Task rescheduled", async () => {
                    const restored = await undoPatch(id, original)
                    setTasks(prev => prev.map(t => t.id === id ? restored : t))
                })
            }
        } catch {
            setTasks(prev => prev.map(t => {
                if (t.id !== id) return t
                const reverted: Task = { ...t }
                for (const key of keys) {
                    ;(reverted as unknown as Record<string, unknown>)[key] = previous[key]
                }
                return reverted
            }))
            toast.error("Could not update the task. Your change was reverted.")
        }
    }, [refreshRelatedTasks])

    const handleSelect = useCallback((id: number, opts: { shift: boolean; orderedIds: number[] }) => {
        const anchor = anchorRef.current
        anchorRef.current = id
        setRawSelected(prev => {
            const next = new Set(prev)
            if (opts.shift && anchor !== null && anchor !== id) {
                const from = opts.orderedIds.indexOf(anchor)
                const to = opts.orderedIds.indexOf(id)
                if (from >= 0 && to >= 0) {
                    const [low, high] = from < to ? [from, to] : [to, from]
                    for (let index = low; index <= high; index += 1) next.add(opts.orderedIds[index])
                    return next
                }
            }
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })
    }, [])

    const handleSelectMany = useCallback((ids: number[], selected: boolean) => {
        anchorRef.current = null
        setRawSelected(prev => {
            const next = new Set(prev)
            for (const id of ids) {
                if (selected) next.add(id)
                else next.delete(id)
            }
            return next
        })
    }, [])

    const handleVisibleChange = useCallback((ids: number[]) => {
        const visible = new Set(ids)
        if (anchorRef.current !== null && !visible.has(anchorRef.current)) anchorRef.current = null
        setRawSelected(prev => {
            const kept = [...prev].filter(id => visible.has(id))
            return kept.length === prev.size ? prev : new Set(kept)
        })
    }, [])

    const selectionCount = selectedIds.size

    useEffect(() => {
        if (selectionCount === 0) return
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return
            const target = event.target as HTMLElement | null
            if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return
            if (document.querySelector('[role="dialog"], [data-slot="popover-content"], [data-slot="select-content"]')) return
            clearSelection()
        }
        window.addEventListener("keydown", onKeyDown)
        return () => window.removeEventListener("keydown", onKeyDown)
    }, [selectionCount, clearSelection])

    useEffect(() => {
        if (selectionCount === 0 || optionsLoadedRef.current) return
        optionsLoadedRef.current = true
        const loadOptions = async () => {
            try {
                const [projectsResponse, labelsResponse] = await Promise.all([
                    fetchApiClient("/v1/projects"),
                    fetchApiClient("/v1/labels"),
                ])
                if (projectsResponse.ok) setProjectOptions((await projectsResponse.json()) as Project[])
                if (labelsResponse.ok) setLabelOptions((await labelsResponse.json()) as Label[])
            } catch {
                optionsLoadedRef.current = false
            }
        }
        void loadOptions()
    }, [selectionCount])

    const runBulk = async (action: BulkAction, value?: number | string | null) => {
        const ids = [...selectedIds]
        if (ids.length === 0) return
        const before = new Map(tasksRef.current.filter(t => selectedIds.has(t.id)).map(t => [t.id, t]))

        setBulkBusy(true)
        try {
            const result = await postBulk(ids, action, value)
            mergeTasks(result.updated)
            const failedIds = new Set(result.failed.map(item => item.id))
            anchorRef.current = null
            setRawSelected(new Set(failedIds))

            if (result.failed.length > 0) {
                toast.error(`${plural(result.failed.length, "task")} could not be updated`, {
                    description: result.failed[0].detail,
                })
            }

            const done = result.updated.map(t => t.id)
            if (done.length === 0) return
            const count = plural(done.length, "task")

            if (action === "complete" || action === "reopen") {
                const target = action === "complete" ? "completed" : "pending"
                const changed = done.filter(id => before.get(id)?.status !== target)
                if (changed.length === 0) return
                toastWithUndo(action === "complete" ? `${count} completed` : `${count} reopened`, async () => {
                    const inverse = await postBulk(changed, action === "complete" ? "reopen" : "complete")
                    mergeTasks(inverse.updated)
                })
            } else if (action === "delete") {
                toastWithUndo(`${count} deleted`, async () => {
                    const settled = await Promise.allSettled(done.map(id => undoDelete(id)))
                    mergeTasks(settled.flatMap(item => (item.status === "fulfilled" ? [item.value] : [])))
                    if (settled.some(item => item.status === "rejected")) throw new Error("Could not restore all tasks")
                })
            } else if (action === "add_label" || action === "remove_label") {
                const labelId = value as number
                const hadLabel = (id: number) => !!before.get(id)?.labels?.some(label => label.id === labelId)
                const changed = done.filter(id => (action === "add_label" ? !hadLabel(id) : hadLabel(id)))
                if (changed.length === 0) return
                toastWithUndo(action === "add_label" ? `Label added to ${count}` : `Label removed from ${count}`, async () => {
                    const inverse = await postBulk(changed, action === "add_label" ? "remove_label" : "add_label", labelId)
                    mergeTasks(inverse.updated)
                })
            } else {
                const field = BULK_FIELDS[action]
                if (!field) return
                const message = action === "move_project" ? `${count} moved` : action === "set_priority" ? `Priority updated for ${count}` : `Due date updated for ${count}`
                toastWithUndo(message, async () => {
                    const settled = await Promise.allSettled(
                        done.map(id => undoPatch(id, { [field]: before.get(id)?.[field] ?? null }))
                    )
                    mergeTasks(settled.flatMap(item => (item.status === "fulfilled" ? [item.value] : [])))
                    if (settled.some(item => item.status === "rejected")) throw new Error("Could not revert all tasks")
                })
            }
        } catch {
            toast.error("Could not update the selected tasks")
        } finally {
            setBulkBusy(false)
        }
    }

    const selection: SelectionProps = {
        selectedIds,
        onSelect: handleSelect,
        onSelectMany: handleSelectMany,
        onVisibleChange: handleVisibleChange,
    }

    const isFiltered = countActiveFilters(filters) > 0
    const viewProps = {
        tasks: filteredTasks,
        isFiltered,
        onResetFilters: resetFilters,
        onTaskUpdate: updateTask,
        onOpenTask: setSelectedTask,
    }
    const completed = {
        show: filters.showDone,
        onShowChange: (show: boolean) => changeFilters({ ...filters, showDone: show }),
    }

    return (
        <div className={selectionCount > 0 ? "flex flex-col gap-4 pb-28" : "flex flex-col gap-4"}>
            <Card className="w-full border-none shadow-none bg-transparent">
                <CardContent className="p-2 pb-2">
                    <TaskInput onTaskAdd={handleTaskAdd} projects={[project]} defaultProjectId={project.id} />
                </CardContent>
            </Card>

            <TaskDetails
                key={selectedTask?.id ?? "empty-task"}
                task={selectedTask}
                isOpen={!!selectedTask}
                onClose={() => setSelectedTask(null)}
                onTaskUpdate={handleTaskUpdate}
                onTaskDelete={handleTaskDelete}
                onTaskRestore={handleTaskRestore}
                onOpenTask={setSelectedTask}
                onRelationsChanged={ids => void refreshRelatedTasks(ids)}
            />

            <div className="flex min-w-0 items-center gap-2">
                {renaming ? (
                    <Input
                        value={renameValue}
                        onChange={event => setRenameValue(event.target.value)}
                        ref={renameInputRef}
                        onBlur={() => {
                            if (!renameEngagedRef.current) {
                                renameInputRef.current?.focus()
                                return
                            }
                            void commitRename()
                        }}
                        onKeyDown={event => {
                            if (event.key === "Enter") {
                                event.preventDefault()
                                void commitRename()
                            } else if (event.key === "Escape") {
                                event.preventDefault()
                                setRenaming(false)
                            }
                        }}
                        disabled={renameBusy}
                        aria-label="Project name"
                        autoFocus
                        className="h-11 max-w-md text-2xl font-semibold"
                    />
                ) : (
                    <h1 className="flex min-w-0 items-center gap-3 text-3xl font-semibold tracking-tight text-foreground">
                        {project.color ? (
                            <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
                        ) : null}
                        <span className="truncate">{project.name}</span>
                    </h1>
                )}
                {project.archived_at ? (
                    <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Archived</span>
                ) : null}
                <ProjectMenu project={project} onUpdated={setProject} onRename={startRename} />
            </div>

            <div className="flex w-full items-center justify-between gap-2">
                <ViewSwitcher value={view} onChange={changeView} />
                <FiltersPopover filters={filters} onChange={changeFilters} tasks={tasks} projectId={project.id} />
            </div>

            <div role="tabpanel" aria-labelledby={`project-view-tab-${view}`} className="min-w-0">
                {view === "list" ? <ListView project={project} {...viewProps} allTasks={tasks} selection={selection} /> : null}
                {view === "table" ? <TableView project={project} {...viewProps} completed={completed} selection={selection} /> : null}
                {view === "gantt" ? <GanttView project={project} {...viewProps} completed={completed} /> : null}
                {view === "kanban" ? (
                    <KanbanView
                        project={project}
                        tasks={tasks}
                        filters={filters}
                        onTaskUpdate={updateTask}
                        onOpenTask={setSelectedTask}
                        onTasksChange={setTasks}
                        onTaskAdd={handleTaskAdd}
                    />
                ) : null}
            </div>

            {selectionCount > 0 && (view === "list" || view === "table") ? (
                <BulkActionBar
                    count={selectionCount}
                    projects={projectOptions}
                    labels={labelOptions}
                    busy={bulkBusy}
                    onAction={(action, value) => void runBulk(action, value)}
                    onClear={clearSelection}
                />
            ) : null}
        </div>
    )
}

export function ProjectClient(props: ProjectClientProps) {
    return (
        <Suspense fallback={null}>
            <ProjectClientInner {...props} />
        </Suspense>
    )
}
