import { fetchApiServer } from "@/lib/api-server"
import type { Project, Task } from "@/lib/types"
import { FavoritesClient } from "./favorites-client"

async function getFavoriteTasks() {
    const res = await fetchApiServer(`/v1/tasks?favorite=true`)
    if (!res.ok) return []
    return (await res.json()) as Task[]
}

async function getProjects() {
    const res = await fetchApiServer("/v1/projects")
    if (!res.ok) return []
    return (await res.json()) as Project[]
}

export default async function FavoritesPage() {
    const tasks = await getFavoriteTasks()
    const projects = await getProjects()
    return <FavoritesClient initialTasks={tasks} initialProjects={projects} />
}
