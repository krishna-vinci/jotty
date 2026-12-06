export const PROJECTS_CHANGED_EVENT = "jotty:projects-changed"
export const FILTERS_CHANGED_EVENT = "jotty:filters-changed"

export function notifyProjectsChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PROJECTS_CHANGED_EVENT))
}

export function notifyFiltersChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(FILTERS_CHANGED_EVENT))
}
