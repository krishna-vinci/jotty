import { notFound } from "next/navigation"

import { fetchApiServer } from "@/lib/api-server"
import type { Project, Task } from "@/lib/types"

import { TaskEditorPage } from "./task-editor-page"

async function getTask(id: string) {
  const response = await fetchApiServer(`/v1/tasks/${id}`, { cache: "no-store" })
  if (!response.ok) {
    return null
  }

  return (await response.json()) as Task
}

async function getProjects() {
  const response = await fetchApiServer("/v1/projects", { cache: "no-store" })
  if (!response.ok) {
    return []
  }

  return (await response.json()) as Project[]
}

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [task, projects] = await Promise.all([getTask(id), getProjects()])

  if (!task) {
    notFound()
  }

  const projectName = projects.find((project) => project.id === task.project_id)?.name ?? "Inbox"

  return <TaskEditorPage key={task.id} initialTask={task} projectName={projectName} />
}
