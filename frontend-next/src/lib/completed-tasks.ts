import type { Task } from "@/lib/types"

export const COMPLETED_PAGE_SIZE = 20

export function isCompleted(task: Pick<Task, "status">): boolean {
  return task.status === "completed"
}

function timeOf(value: string | null | undefined): number | null {
  if (!value) return null
  const time = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`)
  return Number.isNaN(time) ? null : time
}

/** Most recently updated first, missing timestamps last, then highest id first. */
export function compareCompleted(a: Task, b: Task): number {
  const left = timeOf(a.updated_at)
  const right = timeOf(b.updated_at)
  if (left !== right) {
    if (left === null) return 1
    if (right === null) return -1
    return right - left
  }
  return b.id - a.id
}

export interface CompletedSplit {
  open: Task[]
  completed: Task[]
}

/**
 * Splits tasks into the open list and the Completed section. With `nested`, a completed child of an
 * open task in the same list stays in the open list (it renders under its parent) and is not counted
 * as completed. Open tasks always stay in the open list, whatever their parent's status.
 */
export function splitCompleted(tasks: Task[], nested = true): CompletedSplit {
  const openIds = new Set<number>()
  for (const task of tasks) if (!isCompleted(task)) openIds.add(task.id)
  const open: Task[] = []
  const completed: Task[] = []
  for (const task of tasks) {
    const underOpenParent =
      nested && task.parent_id != null && task.parent_id !== task.id && openIds.has(task.parent_id)
    if (!isCompleted(task) || underOpenParent) open.push(task)
    else completed.push(task)
  }
  return { open, completed: completed.sort(compareCompleted) }
}
