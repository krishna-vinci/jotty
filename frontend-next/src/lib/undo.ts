import { toast } from "sonner"

import { fetchApiClient } from "@/lib/api-client"
import type { Task } from "@/lib/types"

const JSON_HEADERS = { "Content-Type": "application/json" }

export function toastWithUndo(
  message: string,
  undo: () => Promise<void> | void,
  opts?: { duration?: number },
) {
  toast(message, {
    duration: opts?.duration ?? 6000,
    action: {
      label: "Undo",
      onClick: async () => {
        try {
          await undo()
        } catch {
          toast.error("Could not undo")
        }
      },
    },
  })
}

async function requestTask(path: string, init: RequestInit): Promise<Task> {
  const response = await fetchApiClient(path, init)
  if (!response.ok) {
    throw new Error(await response.text())
  }
  return (await response.json()) as Task
}

export function undoPatch(taskId: number, previousFields: Record<string, unknown>) {
  return requestTask(`/v1/tasks/${taskId}`, {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify(previousFields),
  })
}

export function undoComplete(taskId: number, previousStatus: Task["status"]) {
  return undoPatch(taskId, { status: previousStatus })
}

export function undoDelete(taskId: number) {
  return requestTask(`/v1/tasks/${taskId}/restore`, { method: "POST" })
}

export function undoMove(taskId: number, bucketId: number, position: number) {
  return requestTask(`/v1/tasks/${taskId}/move`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ bucket_id: bucketId, position }),
  })
}

export function upsertTask(list: Task[], task: Task): Task[] {
  return list.some((item) => item.id === task.id)
    ? list.map((item) => (item.id === task.id ? task : item))
    : [task, ...list]
}

/** Soft-deletes a task and offers Undo; resolves once the server accepted the delete. */
export async function deleteTaskWithUndo(taskId: number, onRestore?: (task: Task) => void) {
  const response = await fetchApiClient(`/v1/tasks/${taskId}`, { method: "DELETE" })
  if (!response.ok) {
    throw new Error(await response.text())
  }
  toastWithUndo("Task deleted", async () => {
    // Restore first: an optional call would skip its arguments when there is no callback.
    const restored = await undoDelete(taskId)
    onRestore?.(restored)
  })
}
