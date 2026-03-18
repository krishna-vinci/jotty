"use client"

import { useState } from "react"
import { Filter, MoreHorizontal } from "lucide-react"

import { TaskDetails } from "@/components/task-details"
import { TaskInput } from "@/components/task-input"
import { TaskRow } from "@/components/task-row"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { fetchApiClient } from "@/lib/api-client"
import type { Project, Task } from "@/lib/types"

export function ProjectClient({ initialProject, initialTasks = [] }: { initialProject: Project, initialTasks: Task[] }) {
    const [project] = useState(initialProject)
    const [tasks, setTasks] = useState(initialTasks)
    const [selectedTask, setSelectedTask] = useState<Task | null>(null)

    const handleTaskAdd = (newTask: Task) => {
        setTasks(prev => [newTask, ...prev]);
    };

    const handleTaskUpdate = (updatedTask: Task) => {
        setTasks(prev => prev.map(t => t.id === updatedTask.id ? updatedTask : t));
    };

    const handleTaskDelete = (taskId: number) => {
        setTasks(prev => prev.filter(t => t.id !== taskId));
    }

    const handleTaskCheck = async (taskId: number, checked: boolean) => {
        const newStatus: Task["status"] = checked ? 'completed' : 'pending';
        setTasks(prev => prev.map(t => t.id === taskId ? { ...t, status: newStatus } : t));
        await fetchApiClient(`/v1/tasks/${taskId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: newStatus })
        });
    };

    const handleFavorite = async (taskId: number, favorite: boolean) => {
        setTasks(prev => prev.map(t => t.id === taskId ? { ...t, is_favorite: favorite } : t));
        await fetchApiClient(`/v1/tasks/${taskId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ is_favorite: favorite })
        });
    };

    return (
        <div className="space-y-6 flex flex-col items-center">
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
            
            <div className="flex items-center justify-center gap-2 mb-4">
                <h1 className="text-3xl font-semibold text-foreground tracking-tight">{project.name}</h1>
                <button className="text-muted-foreground hover:text-foreground">
                    <MoreHorizontal className="h-6 w-6" />
                </button>
            </div>

            <div className="w-full flex items-center justify-between bg-card p-1 rounded-md mb-2">
                <div className="flex items-center gap-1">
                    {["List", "Gantt", "Table", "Kanban"].map(view => (
                         <Button key={view} variant={view === "List" ? "default" : "ghost"} size="sm" className={view === "List" ? "bg-blue-600" : ""}>{view}</Button>
                    ))}
                </div>
                <Button variant="outline" className="gap-2 border-border">
                    <Filter className="h-4 w-4" /> FILTERS
                </Button>
            </div>


            <Card className="w-full min-h-[300px] overflow-hidden border-none shadow-none bg-transparent">
                <CardContent className="p-2 pb-2">
                    <div className="flex flex-col gap-0.5">
                        {tasks.map(task => (
                            <div key={task.id}>
                                <TaskRow
                                    taskId={task.id}
                                    title={task.content}
                                    projectName={null}
                                    isFavorite={task.is_favorite}
                                     dueDateStr={task.due_date}
                                     isRecurring={!!task.repeat_after}
                                     labels={task.labels}
                                     editHref={`/tasks/${task.id}`}
                                     checked={task.status === 'completed'}
                                    onClick={() => setSelectedTask(task)}
                                    onCheckedChange={(v) => handleTaskCheck(task.id, v)}
                                    onFavorite={(favorite) => handleFavorite(task.id, favorite)}
                                />
                            </div>
                        ))}
                        {tasks.length === 0 && (
                            <div className="py-10 text-center text-muted-foreground">
                                No tasks yet in {project.name}!
                            </div>
                        )}
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
