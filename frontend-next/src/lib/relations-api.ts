import { fetchApiClient } from "@/lib/api-client"
import { readApiError } from "@/lib/api-errors"
import type { RelationKind, Task, TaskRelations } from "@/lib/types"

const JSON_HEADERS = { "Content-Type": "application/json" }

export async function fetchRelations(taskId: number, signal?: AbortSignal): Promise<TaskRelations> {
  const response = await fetchApiClient(`/v1/tasks/${taskId}/relations`, { signal })
  if (!response.ok) throw await readApiError(response, "Could not load relations")
  return (await response.json()) as TaskRelations
}

export async function addRelation(taskId: number, otherTaskId: number, kind: RelationKind): Promise<TaskRelations> {
  const response = await fetchApiClient(`/v1/tasks/${taskId}/relations`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ other_task_id: otherTaskId, kind }),
  })
  if (!response.ok) throw await readApiError(response, "Could not add the relation")
  return (await response.json()) as TaskRelations
}

export async function removeRelation(taskId: number, relationId: number): Promise<TaskRelations> {
  const response = await fetchApiClient(`/v1/tasks/${taskId}/relations/${relationId}`, { method: "DELETE" })
  if (!response.ok) throw await readApiError(response, "Could not remove the relation")
  return (await response.json()) as TaskRelations
}

export async function createSubtask(parent: { id: number; project_id: number | null }, content: string): Promise<Task> {
  const response = await fetchApiClient("/v1/tasks", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ content, project_id: parent.project_id, parent_id: parent.id }),
  })
  if (!response.ok) throw await readApiError(response, "Could not create the subtask")
  return (await response.json()) as Task
}
