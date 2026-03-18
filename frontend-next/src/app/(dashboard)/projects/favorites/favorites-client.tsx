"use client"

import { useState } from "react"
import { Star } from "lucide-react"

import { TaskDetails } from "@/components/task-details"
import { TaskRow } from "@/components/task-row"
import { fetchApiClient } from "@/lib/api-client"
import type { Project, Task } from "@/lib/types"

export function FavoritesClient({ initialTasks, initialProjects }: { initialTasks: Task[], initialProjects: Project[] }) {
    const [tasks, setTasks] = useState(initialTasks)
    const [selectedTask, setSelectedTask] = useState<Task | null>(null)

    const handleTaskUpdate = (updatedTask: Task) => {
        setTasks(prev => prev.map(t => t.id === updatedTask.id ? updatedTask : t))
        setSelectedTask(updatedTask)
    }

    const handleTaskDelete = (taskId: number) => {
        setTasks(prev => prev.filter(t => t.id !== taskId))
        setSelectedTask(current => current?.id === taskId ? null : current)
    }

    const handleTaskCheck = async (taskId: number, checked: boolean) => {
        const newStatus: Task["status"] = checked ? 'completed' : 'pending'
        setTasks(prev => prev.map(t => t.id === taskId ? { ...t, status: newStatus } : t));
        await fetchApiClient(`/v1/tasks/${taskId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: newStatus })
        });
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
            />

            {tasks.length === 0 ? (
                <div className="py-16 text-center text-muted-foreground border border-dashed rounded-xl">
                    <Star className="h-8 w-8 mx-auto mb-3 opacity-30" />
                    <p className="font-medium">No favorites yet</p>
                    <p className="text-sm mt-1">Star a task to pin it here.</p>
                </div>
            ) : (
                <div className="divide-y divide-border/50 rounded-xl border border-border overflow-hidden">
                    {tasks.map(task => (
                        <TaskRow
                            key={task.id}
                            taskId={task.id}
                            title={task.content}
                            projectName={initialProjects.find(p => p.id === task.project_id)?.name ?? 'Inbox'}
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
                    ))}
                </div>
            )}
        </div>
    );
}
