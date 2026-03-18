import { fetchApiServer } from "@/lib/api-server"
import { ProjectsClient } from "./projects-client"
import type { Project } from "@/lib/types"

async function getProjects() {
    const res = await fetchApiServer("/v1/projects")
    if (!res.ok) return []
    return (await res.json()) as Project[]
}

export default async function ProjectsPage() {
    const projects = await getProjects()
    return <ProjectsClient initialProjects={projects} />
}
