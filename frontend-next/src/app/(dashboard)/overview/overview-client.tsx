"use client"

import { useEffect, useMemo, useState } from "react"

import { CompletedSection, useCompletedState } from "@/components/completed-section"
import { ProjectCard } from "@/components/project-card"
import { TaskDetails } from "@/components/task-details"
import { TaskInput } from "@/components/task-input"
import { TaskRow } from "@/components/task-row"
import { Card, CardContent } from "@/components/ui/card"
import { fetchApiClient } from "@/lib/api-client"
import { splitCompleted } from "@/lib/completed-tasks"
import { toastWithUndo, undoComplete, upsertTask } from "@/lib/undo"
import { TASK_SYNCED_EVENT, seedTaskSnapshots } from "@/lib/offline-queue"
import { reconcileSyncedTask, type TaskSyncDetail } from "@/lib/offline-queue-core"
import type { Project, Task } from "@/lib/types"

export function OverviewClient({ initialProjects = [], initialTasks = [] }: { initialProjects: Project[], initialTasks: Task[] }) {
    const [projects, setProjects] = useState(initialProjects)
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

    const { open: openTasks, completed: completedTasks } = useMemo(() => splitCompleted(tasks, false), [tasks])
    const completedState = useCompletedState()
    const visibleCompleted = completedState.open ? completedTasks.slice(0, completedState.shown) : []

    const sortedProjects = useMemo(() => {
        return [...projects].sort((a, b) => {
            if (a.is_favorite && !b.is_favorite) return -1;
            if (!a.is_favorite && b.is_favorite) return 1;
            return b.id - a.id;
        });
    }, [projects]);
    
    const handleTaskAdd = (newTask: Task) => {
        setTasks(prev => [newTask, ...prev]);
    };

    const handleTaskUpdate = (updatedTask: Task) => {
        setTasks(prev => prev.map(t => t.id === updatedTask.id ? updatedTask : t));
    };

    const handleTaskDelete = (taskId: number) => {
        setTasks(prev => prev.filter(t => t.id !== taskId));
    }

    const handleTaskRestore = (restored: Task) => {
        setTasks(prev => upsertTask(prev, restored));
    }

    const handleTaskCheck = async (taskId: number, checked: boolean) => {
        const originalTask = tasks.find(t => t.id === taskId);
        if (!originalTask) return;

        const newStatus: Task["status"] = checked ? 'completed' : 'pending';
        
        // Optimistic update
        const updatedTasks = tasks.map(t => t.id === taskId ? { ...t, status: newStatus } : t);
        setTasks(updatedTasks);

        try {
            const response = await fetchApiClient(`/v1/tasks/${taskId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: newStatus })
            });
            if (!response.ok) {
                throw new Error(await response.text());
            }
            const saved = (await response.json()) as Task;
            setTasks(prev => prev.map(t => t.id === taskId ? saved : t));
            toastWithUndo(checked ? "Task completed" : "Task reopened", async () => {
                const restored = await undoComplete(taskId, originalTask.status);
                setTasks(prev => prev.map(t => t.id === taskId ? restored : t));
            });
        } catch {
            // Revert on error
            setTasks(tasks);
        }
    };

    const handleFavorite = async (taskId: number, fav: boolean) => {
        setTasks(prev => prev.map(t => t.id === taskId ? { ...t, is_favorite: fav } : t));
        await fetchApiClient(`/v1/tasks/${taskId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ is_favorite: fav })
        });
    };

    const handleProjectFavorite = async (projectId: number, fav: boolean) => {
        setProjects(prev => prev.map(p => p.id === projectId ? { ...p, is_favorite: fav } : p));
        await fetchApiClient(`/v1/projects/${projectId}`, {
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
            projectName={task.project_id ? projects.find(p => p.id === task.project_id)?.name ?? null : "Inbox"}
            isFavorite={task.is_favorite}
            dueDateStr={task.due_date}
            isRecurring={!!task.repeat_after}
            labels={task.labels}
            editHref={`/tasks/${task.id}`}
            checked={task.status === 'completed'}
            onClick={() => setSelectedTask(task)}
            onCheckedChange={(checked) => handleTaskCheck(task.id, checked)}
            onFavorite={(fav) => handleFavorite(task.id, fav)}
        />
    );

    return (
        <div className="space-y-8">
            <h1 className="text-3xl font-bold tracking-tight">Overview</h1>
            <Card className="w-full border-none shadow-none bg-card/40">
                <CardContent className="p-2 pb-2">
                    <TaskInput onTaskAdd={handleTaskAdd} projects={projects} />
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
            />

            <section>
                <Card className="w-full border-none shadow-sm dark:shadow-[0_2px_8px_rgba(0,0,0,0.2)] bg-card">
                    <CardContent className="p-5 pb-4">
                        <div className="mb-3 ml-1 flex items-center justify-between gap-3">
                            <h2 className="text-[15px] font-semibold text-card-foreground">Current Tasks</h2>
                            <span className="rounded-full border border-border/70 bg-muted/40 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                                {openTasks.length} task{openTasks.length === 1 ? "" : "s"}
                            </span>
                        </div>
                        <ul className="m-0 flex max-h-[calc(100vh-22rem)] min-h-[18rem] flex-col gap-0.5 overflow-y-auto p-0 list-none">
                            {openTasks.map(task => (
                                <li key={task.id}>{renderRow(task)}</li>
                            ))}
                            {completedTasks.length > 0 && (
                                <li className="mt-2">
                                    <CompletedSection state={completedState} total={completedTasks.length}>
                                        {visibleCompleted.map(renderRow)}
                                    </CompletedSection>
                                </li>
                            )}
                             {tasks.length === 0 && (
                                <li className="my-2 flex min-h-[14rem] flex-col items-center justify-center rounded-xl border border-dashed border-border/80 bg-muted/20 px-4 py-10 text-center text-sm text-muted-foreground">
                                    <p className="font-medium text-foreground">No tasks yet</p>
                                    <p className="mt-1 max-w-sm">Use quick add above to create your first task, assign it to a project, and start building your workflow.</p>
                                </li>
                             )}
                        </ul>
                    </CardContent>
                </Card>
            </section>
            
            <section>
                <h2 className="text-base font-semibold mb-3 text-foreground tracking-wide">Projects</h2>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    {sortedProjects.slice(0, 4).map(project => (
                        <ProjectCard
                            key={project.id}
                            id={project.id}
                            name={project.name}
                            isFavorite={project.is_favorite}
                            isActive={false}
                            onToggleFavorite={handleProjectFavorite}
                            project={project}
                            onProjectUpdated={(updated) => setProjects(prev => prev.map(p => p.id === updated.id ? updated : p))}
                            onProjectDeleted={(deleted) => setProjects(prev => prev.filter(p => p.id !== deleted.id))}
                        />
                    ))}
                    {projects.length === 0 && (
                        <Card className="h-32 col-span-2 flex items-center justify-center">
                            <p className="text-muted-foreground text-sm">Create a project to get started</p>
                        </Card>
                    )}
                </div>
            </section>
        </div>
    );
}
