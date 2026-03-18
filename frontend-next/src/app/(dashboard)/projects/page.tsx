import { fetchApiServer } from "@/lib/api-server"
import { ProjectsClient } from "./projects-client"
import type { Project, Task } from "@/lib/types"

async function getProjects() {
    const res = await fetchApiServer("/v1/projects")
    if (!res.ok) return []
    return (await res.json()) as Project[]
}

async function getTasks() {
    const res = await fetchApiServer("/v1/tasks")
    if (!res.ok) return []
    return (await res.json()) as Task[]
}

export default async function ProjectsPage() {
    const [projects, tasks] = await Promise.all([getProjects(), getTasks()])
    return <ProjectsClient initialProjects={projects} initialTasks={tasks} />
}
