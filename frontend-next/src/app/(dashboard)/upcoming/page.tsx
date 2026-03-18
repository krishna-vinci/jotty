import { fetchApiServer } from "@/lib/api-server"
import type { Project, Task, UserProfile } from "@/lib/types"
import { UpcomingClient } from "./upcoming-client"

async function getTasks() {
  const res = await fetchApiServer("/v1/tasks")
  if (!res.ok) return []
  return (await res.json()) as Task[]
}

async function getProjects() {
  const res = await fetchApiServer("/v1/projects")
  if (!res.ok) return []
  return (await res.json()) as Project[]
}

async function getMe() {
  const res = await fetchApiServer("/v1/auth/me", { cache: "no-store" })
  if (!res.ok) return null
  return (await res.json()) as UserProfile
}

export default async function UpcomingPage() {
  const [tasks, projects, me] = await Promise.all([getTasks(), getProjects(), getMe()])

  return <UpcomingClient initialTasks={tasks} initialProjects={projects} timezone={me?.timezone || "UTC"} />
}
