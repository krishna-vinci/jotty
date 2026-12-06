"use client"

import { Suspense, useCallback, useMemo, useRef, useState } from "react"
import { MoreHorizontal } from "lucide-react"
import { toast } from "sonner"

import { FiltersPopover, DEFAULT_TASK_FILTERS, applyTaskFilters, countActiveFilters, type TaskFilters } from "@/components/project-views/filters-popover"
import { GanttView } from "@/components/project-views/gantt-view"
import { KanbanView } from "@/components/project-views/kanban-view"
import { ListView } from "@/components/project-views/list-view"
import { TableView } from "@/components/project-views/table-view"
import type { TaskPatch } from "@/components/project-views/types"
import { useProjectView } from "@/components/project-views/use-project-view"
import { ViewSwitcher } from "@/components/project-views/view-switcher"
import { TaskDetails } from "@/components/task-details"
import { TaskInput } from "@/components/task-input"
import { Card, CardContent } from "@/components/ui/card"
import { fetchApiClient } from "@/lib/api-client"
import type { Project, Task } from "@/lib/types"

interface ProjectClientProps {
    initialProject: Project
    initialTasks: Task[]
}

function ProjectClientInner({ initialProject, initialTasks = [] }: ProjectClientProps) {
    const [project] = useState(initialProject)
    const [tasks, setTasks] = useState(initialTasks)
    const [filters, setFilters] = useState<TaskFilters>(DEFAULT_TASK_FILTERS)
    const [selectedTask, setSelectedTask] = useState<Task | null>(null)
    const { view, setView } = useProjectView(project.id)

    const tasksRef = useRef(tasks)
    tasksRef.current = tasks

    const filteredTasks = useMemo(() => applyTaskFilters(tasks, filters), [tasks, filters])
    const resetFilters = useCallback(() => setFilters(DEFAULT_TASK_FILTERS), [])

    const handleTaskAdd = (newTask: Task) => {
        setTasks(prev => [newTask, ...prev])
    }

    const handleTaskUpdate = (updatedTask: Task) => {
        setTasks(prev => prev.map(t => t.id === updatedTask.id ? updatedTask : t))
    }

    const handleTaskDelete = (taskId: number) => {
        setTasks(prev => prev.filter(t => t.id !== taskId))
    }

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
    }, [])

    const isFiltered = countActiveFilters(filters) > 0
    const viewProps = {
        tasks: filteredTasks,
        isFiltered,
        onResetFilters: resetFilters,
        onTaskUpdate: updateTask,
        onOpenTask: setSelectedTask,
    }

    return (
        <div className="flex flex-col gap-4">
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
            />

            <div className="flex items-center gap-2">
                <h1 className="text-3xl font-semibold text-foreground tracking-tight">{project.name}</h1>
                <button type="button" aria-label="Project actions" className="text-muted-foreground hover:text-foreground">
                    <MoreHorizontal className="h-6 w-6" />
                </button>
            </div>

            <div className="flex w-full items-center justify-between gap-2">
                <ViewSwitcher value={view} onChange={setView} />
                <FiltersPopover filters={filters} onChange={setFilters} tasks={tasks} />
            </div>

            <div role="tabpanel" aria-labelledby={`project-view-tab-${view}`} className="min-w-0">
                {view === "list" ? <ListView project={project} {...viewProps} /> : null}
                {view === "table" ? <TableView project={project} {...viewProps} /> : null}
                {view === "gantt" ? <GanttView project={project} {...viewProps} /> : null}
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
