"use client"

import { useMemo, useState } from "react"
import { Star } from "lucide-react"

import { CompletedSection, useCompletedState } from "@/components/completed-section"
import { TaskDetails } from "@/components/task-details"
import { TaskRow } from "@/components/task-row"
import { fetchApiClient } from "@/lib/api-client"
import { splitCompleted } from "@/lib/completed-tasks"
import { toastWithUndo, undoComplete, upsertTask } from "@/lib/undo"
import type { Project, Task } from "@/lib/types"

export function FavoritesClient({ initialTasks, initialProjects }: { initialTasks: Task[], initialProjects: Project[] }) {
    const [tasks, setTasks] = useState(initialTasks)
    const [selectedTask, setSelectedTask] = useState<Task | null>(null)
    const { open: openTasks, completed: completedTasks } = useMemo(() => splitCompleted(tasks, false), [tasks])
    const completedState = useCompletedState()
    const visibleCompleted = completedState.open ? completedTasks.slice(0, completedState.shown) : []

    const handleTaskUpdate = (updatedTask: Task) => {
        setTasks(prev => prev.map(t => t.id === updatedTask.id ? updatedTask : t))
        setSelectedTask(updatedTask)
    }

    const handleTaskDelete = (taskId: number) => {
        setTasks(prev => prev.filter(t => t.id !== taskId))
        setSelectedTask(current => current?.id === taskId ? null : current)
    }

    const handleTaskRestore = (restored: Task) => {
        if (restored.is_favorite) {
            setTasks(prev => upsertTask(prev, restored))
        }
    }

    const handleTaskCheck = async (taskId: number, checked: boolean) => {
        const previous = tasks.find(t => t.id === taskId)
        const newStatus: Task["status"] = checked ? 'completed' : 'pending'
        setTasks(prev => prev.map(t => t.id === taskId ? { ...t, status: newStatus } : t));
        const response = await fetchApiClient(`/v1/tasks/${taskId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: newStatus })
        });
        if (!response.ok || !previous) return
        toastWithUndo(checked ? "Task completed" : "Task reopened", async () => {
            const restored = await undoComplete(taskId, previous.status)
            setTasks(prev => prev.map(t => t.id === taskId ? restored : t))
        })
    };

    const handleFavorite = async (taskId: number, fav: boolean) => {
        if (!fav) {
            setTasks(prev => prev.filter(t => t.id !== taskId));
        }
        await fetchApiClient(`/v1/tasks/${taskId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ is_favorite: fav })
        });
    };

    const renderRow = (task: Task) => (
        <TaskRow
            key={task.id}
            taskId={task.id}
            title={task.content}
            projectName={task.project_id ? initialProjects.find(p => p.id === task.project_id)?.name ?? null : 'Inbox'}
            isFavorite={task.is_favorite}
            dueDateStr={task.due_date}
            isRecurring={!!task.repeat_after}
            labels={task.labels}
            editHref={`/tasks/${task.id}`}
            checked={task.status === 'completed'}
            onClick={() => setSelectedTask(task)}
            onCheckedChange={(v) => handleTaskCheck(task.id, v)}
            onFavorite={(v) => handleFavorite(task.id, v)}
        />
    )

    return (
        <div className="space-y-6">
            <div className="flex items-center gap-3">
                <Star className="h-6 w-6 text-orange-400 fill-orange-400" />
                <h1 className="text-2xl font-bold">Favorites</h1>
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

            {tasks.length === 0 ? (
                <div className="py-16 text-center text-muted-foreground border border-dashed rounded-xl">
                    <Star className="h-8 w-8 mx-auto mb-3 opacity-30" />
                    <p className="font-medium">No favorites yet</p>
                    <p className="text-sm mt-1">Star a task to pin it here.</p>
                </div>
            ) : (
                <div className="space-y-4">
                    {openTasks.length > 0 && (
                        <div className="divide-y divide-border/50 rounded-xl border border-border overflow-hidden">
                            {openTasks.map(renderRow)}
                        </div>
                    )}
                    <CompletedSection state={completedState} total={completedTasks.length}>
                        <div className="divide-y divide-border/50 rounded-xl border border-border overflow-hidden">
                            {visibleCompleted.map(renderRow)}
                        </div>
                    </CompletedSection>
                </div>
            )}
        </div>
    );
}
