import { fetchApiClient } from "@/lib/api-client"
import { readApiError } from "@/lib/api-errors"
import { notifyProjectsChanged } from "@/lib/app-events"
import type { Project } from "@/lib/types"

const JSON_HEADERS = { "Content-Type": "application/json" }

export const ARCHIVE_FIRST_MESSAGE = "Archive the project before deleting it"

export type ProjectPatch = Partial<{
  name: string
  color: string | null
  is_favorite: boolean
  archived: boolean
}>

export function isInboxProject(project: Pick<Project, "name" | "is_persistent">) {
  return project.name === "Inbox" || project.is_persistent
}

export async function patchProject(id: number, patch: ProjectPatch): Promise<Project> {
  const response = await fetchApiClient(`/v1/projects/${id}`, {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify(patch),
  })
  if (!response.ok) throw await readApiError(response, "Could not update the project")
  notifyProjectsChanged()
  return (await response.json()) as Project
}

export async function duplicateProject(id: number): Promise<Project> {
  const response = await fetchApiClient(`/v1/projects/${id}/duplicate`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({}),
  })
  if (!response.ok) throw await readApiError(response, "Could not duplicate the project")
  notifyProjectsChanged()
  return (await response.json()) as Project
}

export async function deleteProject(id: number): Promise<{ trashed_tasks: number }> {
  const response = await fetchApiClient(`/v1/projects/${id}`, { method: "DELETE" })
  if (!response.ok) throw await readApiError(response, "Could not delete the project")
  notifyProjectsChanged()
  const data = (await response.json()) as { trashed_tasks?: number }
  return { trashed_tasks: data.trashed_tasks ?? 0 }
}
