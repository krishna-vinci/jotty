"use client"

import * as React from "react"
import { useState } from "react"
import { TaskInput } from "@/components/task-input"
import { ProjectCard } from "@/components/project-card"
import { TaskRow } from "@/components/task-row"
import { Card, CardContent } from "@/components/ui/card"
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog"

export default function OverviewPage() {
  const [tasks, setTasks] = useState<any[]>([])
  const [projects, setProjects] = useState<any[]>([])
  const [selectedTask, setSelectedTask] = useState<any>(null)
  const [isTaskDetailsOpen, setIsTaskDetailsOpen] = useState(false)

  const sortedTasks = [...tasks].sort((a, b) => {
    const aCompleted = a.status === "completed"
    const bCompleted = b.status === "completed"
    if (aCompleted && !bCompleted) return 1
    if (!aCompleted && bCompleted) return -1
    return 0
  })

  const sortedProjects = [...projects].sort((a, b) => {
    if (a.is_favorite && !b.is_favorite) return -1
    if (!a.is_favorite && b.is_favorite) return 1
    return b.id - a.id
  })

  const handleTaskAdd = async (taskData: { title: string; project: string | null }) => {
    // Implement API call to FastAPI here later
    const newTask = {
      id: Date.now(),
      content: taskData.title,
      status: "pending",
      is_favorite: false,
    }
    setTasks([newTask, ...tasks])
  }

  const handleTaskCheck = (taskId: number, checked: boolean) => {
    setTasks(
      tasks.map((t) =>
        t.id === taskId ? { ...t, status: checked ? "completed" : "pending" } : t
      )
    )
  }

  const handleFavorite = (taskId: number, fav: boolean) => {
    setTasks(
      tasks.map((t) => (t.id === taskId ? { ...t, is_favorite: fav } : t))
    )
  }

  const handleProjectFavorite = (projectId: number, fav: boolean) => {
    setProjects(
      projects.map((p) => (p.id === projectId ? { ...p, is_favorite: fav } : p))
    )
  }

  const openTaskDetails = (task: any) => {
    setSelectedTask(task)
    setIsTaskDetailsOpen(true)
  }

  return (
    <div className="p-8 space-y-8">
      <div className="flex flex-col space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">Overview</h1>
        <p className="text-muted-foreground">Manage your day and recent tasks.</p>
      </div>

      <Card className="w-full border-none shadow-none bg-card/40">
        <CardContent className="p-2 pb-2">
          <TaskInput onAdd={handleTaskAdd} />
        </CardContent>
      </Card>

      <Dialog open={isTaskDetailsOpen} onOpenChange={setIsTaskDetailsOpen}>
        <DialogContent className="max-w-[600px] p-6 gap-4">
          <DialogTitle>{selectedTask?.content || "Task details"}</DialogTitle>
          <DialogDescription>
             We will implement the TaskDetails component here soon!
          </DialogDescription>
        </DialogContent>
      </Dialog>

      <section>
        <Card className="w-full border-none shadow-sm dark:shadow-[0_2px_8px_rgba(0,0,0,0.2)] bg-card">
          <CardContent className="p-5 pb-4">
            <h2 className="text-[15px] font-semibold text-card-foreground mb-3 ml-1">
              Current Tasks
            </h2>

            <ul className="max-h-[440px] overflow-y-auto flex flex-col gap-0.5 m-0 p-0 list-none">
              {sortedTasks.map((task) => {
                const projectName = task.project_id
                  ? projects.find((p) => p.id === task.project_id)?.name ?? "Inbox"
                  : "Inbox"

                return (
                  <TaskRow
                    key={task.id}
                    task={task}
                    projectName={projectName}
                    onToggleCheck={handleTaskCheck}
                    onToggleStar={handleFavorite}
                    onClick={openTaskDetails}
                  />
                )
              })}

              {tasks.length === 0 && (
                <li className="py-10 text-center text-muted-foreground text-sm">
                  No tasks yet. Enjoy your day!
                </li>
              )}
            </ul>
          </CardContent>
        </Card>
      </section>

      <section>
        <h2 className="text-base font-semibold mb-3 text-foreground tracking-wide">
          Projects
        </h2>
        <div className="grid grid-cols-2 gap-4">
          {sortedProjects.slice(0, 4).map((project) => (
            <ProjectCard
              key={project.id}
              id={project.id}
              name={project.name}
              isFavorite={project.is_favorite ?? false}
              isActive={false}
              onToggleFavorite={handleProjectFavorite}
            />
          ))}

          {projects.length === 0 && (
            <Card className="h-32 col-span-2 flex items-center justify-center">
              <p className="text-muted-foreground text-sm">
                Create a project to get started
              </p>
            </Card>
          )}
        </div>
      </section>
    </div>
  )
}
