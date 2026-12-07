import type { Task } from "@/lib/types"

export const POSITION_STEP = 1024

export function computePosition(prev: number | null | undefined, next: number | null | undefined): number {
  const hasPrev = typeof prev === "number"
  const hasNext = typeof next === "number"
  if (hasPrev && hasNext) return (prev + next) / 2
  if (hasNext) return next - POSITION_STEP
  if (hasPrev) return prev + POSITION_STEP
  return POSITION_STEP
}

export function sortByPosition(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    const left = a.kanban_position ?? Number.POSITIVE_INFINITY
    const right = b.kanban_position ?? Number.POSITIVE_INFINITY
    if (left !== right) return left < right ? -1 : 1
    return a.id - b.id
  })
}

export const DONE_COLUMN_LIMIT = 10

/** A done column shows only its last cards until expanded; hidden counts the cards left out. */
export function limitColumn(ids: number[], isDone: boolean, expanded: boolean): { shown: number[]; hidden: number } {
  if (!isDone || expanded || ids.length <= DONE_COLUMN_LIMIT) return { shown: ids, hidden: 0 }
  return { shown: ids.slice(-DONE_COLUMN_LIMIT), hidden: ids.length - DONE_COLUMN_LIMIT }
}

/**
 * Position for taskId at its index in ids, which is the full ordered column. Appending lands after
 * the real last card of `column`, even when filters or the done-column limit hide it.
 */
export function dropPosition(
  ids: number[],
  taskId: number,
  positionOf: (id: number) => number | null | undefined,
  column: number[],
): number {
  const index = ids.indexOf(taskId)
  if (index >= 0 && index < ids.length - 1) {
    return computePosition(index > 0 ? positionOf(ids[index - 1]) : null, positionOf(ids[index + 1]))
  }
  const rest = column.filter((id) => id !== taskId)
  return computePosition(rest.length > 0 ? positionOf(rest[rest.length - 1]) : null, null)
}

export async function readApiError(response: Response, fallback: string): Promise<string> {
  try {
    const data = (await response.json()) as { detail?: unknown }
    if (typeof data.detail === "string" && data.detail) return data.detail
  } catch {
    // body was not JSON
  }
  return fallback
}

export const cardId = (taskId: number) => `task-${taskId}`
export const columnId = (bucketId: number) => `col-${bucketId}`
export const dropId = (bucketId: number) => `drop-${bucketId}`
