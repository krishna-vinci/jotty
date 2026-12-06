"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { Filter, Pin, Plus } from "lucide-react"

import { ProjectCard } from "@/components/project-card"
import { TaskDetails } from "@/components/task-details"
import { TaskRow } from "@/components/task-row"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { fetchApiClient } from "@/lib/api-client"
import { notifyProjectsChanged } from "@/lib/app-events"
import type { Project, Task } from "@/lib/types"

interface ProjectsClientProps {
  initialProjects: Project[]
  initialTasks: Task[]
}

export function ProjectsClient({ initialProjects, initialTasks }: ProjectsClientProps) {
  const [projects, setProjects] = useState(initialProjects)
  const [tasks, setTasks] = useState(initialTasks)
  const [selectedTask, setSelectedTask] = useState<Task | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const visibleProjects = projects

  const toggleArchived = async (show: boolean) => {
    setShowArchived(show)
    try {
      const response = await fetchApiClient(show ? "/v1/projects?include_archived=true" : "/v1/projects")
      if (response.ok) setProjects((await response.json()) as Project[])
    } catch {
      // keep the current list when the refresh fails
    }
  }

  const orderedProjects = useMemo(() => {
    return [...visibleProjects].sort((a, b) => {
      if (a.is_favorite && !b.is_favorite) return -1
      if (!a.is_favorite && b.is_favorite) return 1
      return a.name.localeCompare(b.name)
    })
  }, [visibleProjects])

  const spotlightProjects = orderedProjects.slice(0, 4)
  const remainingProjects = orderedProjects.slice(4)
  const tasksByProject = useMemo(() => {
    const grouped = new Map<number, Task[]>()
    for (const task of tasks) {
      if (!task.project_id || task.status === "completed") {
        continue
      }

      const bucket = grouped.get(task.project_id) ?? []
      bucket.push(task)
      grouped.set(task.project_id, bucket)
    }

    for (const [projectId, projectTasks] of grouped.entries()) {
      grouped.set(projectId, [...projectTasks].sort((a, b) => {
        if (a.due_date && b.due_date) return a.due_date.localeCompare(b.due_date)
        if (a.due_date) return -1
        if (b.due_date) return 1
        return b.id - a.id
      }))
    }

    return grouped
  }, [tasks])

  const createProject = async (event: React.FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError(null)

    try {
      const response = await fetchApiClient("/v1/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description, is_persistent: false, is_favorite: false }),
      })

      if (!response.ok) {
        throw new Error(await response.text())
      }

      const project = (await response.json()) as Project
      setProjects((current) => [...current, project])
      notifyProjectsChanged()
      setName("")
      setDescription("")
      setIsCreateOpen(false)
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create project")
    } finally {
      setSaving(false)
    }
  }

  const handleProjectFavorite = async (projectId: number, favorite: boolean) => {
    setProjects((current) => current.map((project) => (project.id === projectId ? { ...project, is_favorite: favorite } : project)))
    await fetchApiClient(`/v1/projects/${projectId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_favorite: favorite }),
    })
  }

  const handleProjectUpdated = (updated: Project) => {
    setProjects((current) => current.map((project) => (project.id === updated.id ? updated : project)))
  }

  const handleProjectDeleted = (deleted: Project) => {
    setProjects((current) => current.filter((project) => project.id !== deleted.id))
  }

  const handleTaskUpdate = (updatedTask: Task) => {
    setTasks((current) => current.map((task) => (task.id === updatedTask.id ? updatedTask : task)))
    setSelectedTask(updatedTask)
  }

  const handleTaskDelete = (taskId: number) => {
    setTasks((current) => current.filter((task) => task.id !== taskId))
    setSelectedTask((current) => (current?.id === taskId ? null : current))
  }

  const handleTaskCheck = async (taskId: number, checked: boolean) => {
    const status: Task["status"] = checked ? "completed" : "pending"
    setTasks((current) => current.map((task) => (task.id === taskId ? { ...task, status } : task)))
    await fetchApiClient(`/v1/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    })
  }

  const handleTaskFavorite = async (taskId: number, favorite: boolean) => {
    setTasks((current) => current.map((task) => (task.id === taskId ? { ...task, is_favorite: favorite } : task)))
    await fetchApiClient(`/v1/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_favorite: favorite }),
    })
  }

  return (
    <>
      <TaskDetails
        key={selectedTask?.id ?? "empty-task"}
        task={selectedTask}
        isOpen={!!selectedTask}
        onClose={() => setSelectedTask(null)}
        onTaskUpdate={handleTaskUpdate}
        onTaskDelete={handleTaskDelete}
      />

      <div className="space-y-8">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Checkbox id="showArchived" checked={showArchived} onCheckedChange={(checked) => void toggleArchived(Boolean(checked))} />
            <label htmlFor="showArchived" className="cursor-pointer text-sm font-medium leading-none text-foreground">
              Show Archived
            </label>
          </div>

          <div className="flex items-center gap-3">
            <Button variant="outline" className="gap-2" asChild>
              <Link href="/filters/new">
                <Filter className="h-4 w-4" />
                New Saved Filter
              </Link>
            </Button>
            <Button className="gap-2 bg-blue-600 text-white hover:bg-blue-700" onClick={() => setIsCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              New Project
            </Button>
          </div>
        </div>

        {spotlightProjects.length > 0 ? (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Pin className="h-4 w-4 text-blue-600" />
              <h2 className="text-base font-semibold">Project focus</h2>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {spotlightProjects.map((project) => {
                const projectTasks = tasksByProject.get(project.id) ?? []
                return (
                  <Card key={project.id} className="overflow-hidden">
                    <CardHeader className="border-b bg-muted/20 py-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <CardTitle className="text-base">
                            <Link href={`/projects/${project.id}`} className="hover:text-blue-600">
                              {project.name}
                            </Link>
                          </CardTitle>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {projectTasks.length} active task{projectTasks.length === 1 ? "" : "s"}
                          </p>
                        </div>
                        <Button variant="ghost" size="sm" onClick={() => void handleProjectFavorite(project.id, !project.is_favorite)}>
                          {project.is_favorite ? "Unpin" : "Pin"}
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent className="p-2">
                      {projectTasks.length > 0 ? (
                        <div className="flex flex-col gap-0.5">
                          {projectTasks.slice(0, 5).map((task) => (
                            <TaskRow
                              key={task.id}
                              taskId={task.id}
                              title={task.content}
                              projectName={project.name}
                              isFavorite={task.is_favorite}
                              dueDateStr={task.due_date}
                              isRecurring={!!task.repeat_after}
                              labels={task.labels}
                              editHref={`/tasks/${task.id}`}
                              checked={task.status === "completed"}
                              onClick={() => setSelectedTask(task)}
                              onCheckedChange={(checked) => void handleTaskCheck(task.id, checked)}
                              onFavorite={(favorite) => void handleTaskFavorite(task.id, favorite)}
                            />
                          ))}
                        </div>
                      ) : (
                        <div className="py-10 text-center text-sm text-muted-foreground">No active tasks in this project yet.</div>
                      )}
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          </section>
        ) : null}

        <section className="space-y-3">
          <h2 className="text-base font-semibold">All projects</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {remainingProjects.map((project) => (
              <ProjectCard
                key={project.id}
                id={project.id}
                name={project.name}
                isFavorite={project.is_favorite}
                isActive={false}
                onToggleFavorite={handleProjectFavorite}
                project={project}
                onProjectUpdated={handleProjectUpdated}
                onProjectDeleted={handleProjectDeleted}
              />
            ))}
            {orderedProjects.length === 0 ? (
              <div className="col-span-full rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
                No projects yet. Create your first project to get started.
              </div>
            ) : null}
          </div>
          {remainingProjects.length === 0 && orderedProjects.length > 0 ? (
            <p className="text-sm text-muted-foreground">All projects are already shown in the focus section.</p>
          ) : null}
        </section>
      </div>

      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Project</DialogTitle>
            <DialogDescription>Add a new project for organizing tasks, AI drafts, and recordings.</DialogDescription>
          </DialogHeader>

          <form onSubmit={(event) => void createProject(event)} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="project-name" className="text-sm font-medium">Project name</label>
              <Input id="project-name" value={name} onChange={(event) => setName(event.target.value)} required />
            </div>

            <div className="space-y-2">
              <label htmlFor="project-description" className="text-sm font-medium">Description</label>
              <Input id="project-description" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Optional" />
            </div>

            {error ? <div className="rounded-md border border-destructive/20 bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</div> : null}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !name.trim()}>
                {saving ? "Creating..." : "Create Project"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
