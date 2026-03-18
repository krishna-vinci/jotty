import { fetchApiServer } from "@/lib/api-server"
import type { Project, Task } from "@/lib/types"
import { ProjectClient } from "./project-client"

async function getProject(id: string) {
    const res = await fetchApiServer(`/v1/projects/${id}`)
    if (!res.ok) return null
    return (await res.json()) as Project
}

async function getProjectTasks(id: string) {
    const res = await fetchApiServer(`/v1/tasks?project_id=${id}`)
    if (!res.ok) return []
    return (await res.json()) as Task[]
}

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params
    const project = await getProject(id)
    const tasks = await getProjectTasks(id)

    if (!project) {
        return <div>Project not found</div>
    }

    return <ProjectClient initialProject={project} initialTasks={tasks} />
}
