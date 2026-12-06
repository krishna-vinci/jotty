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
