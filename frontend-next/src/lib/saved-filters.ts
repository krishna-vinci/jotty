import { fetchApiClient } from "@/lib/api-client"
import { readApiError } from "@/lib/api-errors"
import { notifyFiltersChanged } from "@/lib/app-events"
import type { Label, Project, SavedFilter, SavedFilterCriteria } from "@/lib/types"

const JSON_HEADERS = { "Content-Type": "application/json" }

export const EMPTY_CRITERIA: SavedFilterCriteria = {
  search: "",
  show_done: true,
  priority: null,
  label_ids: [],
  project_ids: [],
  due_from: null,
  due_to: null,
}

export function normalizeCriteria(raw: Partial<SavedFilterCriteria> | null | undefined): SavedFilterCriteria {
  return {
    search: raw?.search ?? "",
    show_done: raw?.show_done ?? true,
    priority: raw?.priority ?? null,
    label_ids: raw?.label_ids ?? [],
    project_ids: raw?.project_ids ?? [],
    due_from: raw?.due_from || null,
    due_to: raw?.due_to || null,
  }
}

export function describeCriteria(
  criteria: SavedFilterCriteria,
  labels: Label[],
  projects: Project[]
): string[] {
  const chips: string[] = []
  if (criteria.search.trim()) chips.push(`Search: ${criteria.search.trim()}`)
  if (!criteria.show_done) chips.push("Hiding done tasks")
  if (criteria.priority !== null) chips.push(`Priority ${criteria.priority}`)
  for (const id of criteria.label_ids) {
    chips.push(`Label: ${labels.find((label) => label.id === id)?.title ?? `#${id}`}`)
  }
  for (const id of criteria.project_ids) {
    chips.push(`Project: ${projects.find((project) => project.id === id)?.name ?? `#${id}`}`)
  }
  if (criteria.due_from) chips.push(`Due from ${criteria.due_from}`)
  if (criteria.due_to) chips.push(`Due until ${criteria.due_to}`)
  return chips
}

export async function createSavedFilter(title: string, filters: SavedFilterCriteria): Promise<SavedFilter> {
  const response = await fetchApiClient("/v1/filters", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ title, filters }),
  })
  if (!response.ok) throw await readApiError(response, "Could not save the filter")
  notifyFiltersChanged()
  return (await response.json()) as SavedFilter
}

export async function updateSavedFilter(
  id: number,
  patch: { title?: string; filters?: SavedFilterCriteria }
): Promise<SavedFilter> {
  const response = await fetchApiClient(`/v1/filters/${id}`, {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify(patch),
  })
  if (!response.ok) throw await readApiError(response, "Could not update the filter")
  notifyFiltersChanged()
  return (await response.json()) as SavedFilter
}

export async function deleteSavedFilter(id: number): Promise<void> {
  const response = await fetchApiClient(`/v1/filters/${id}`, { method: "DELETE" })
  if (!response.ok) throw await readApiError(response, "Could not delete the filter")
  notifyFiltersChanged()
}
