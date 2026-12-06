export type MutationKind = "create" | "patch" | "delete" | "move" | "restore" | "bulk"

export interface MutationClass {
  kind: MutationKind
  taskId?: number
}

export interface QueuedMutation {
  id?: number
  method: string
  endpoint: string
  body: string | null
  headers: Record<string, string>
  createdAt: number
  taskId?: number
  tempId?: number
}

export interface SyntheticResult {
  status: number
  body: unknown
}

export interface TaskSyncDetail {
  tempId?: number
  task: { id: number } & Record<string, unknown>
}

export const BACKOFF_BASE_MS = 1000
export const BACKOFF_MAX_MS = 5 * 60 * 1000
export const POLL_INTERVAL_MS = 30_000

const TASK_PATH = /^\/v1\/tasks(?:\/(?:(bulk)|(-?\d+)(?:\/(move|restore))?))?\/?$/
const TEMP_ID_KEYS = new Set(["task_id", "task_ids", "parent_task_id"])

export function classifyMutation(method: string, endpoint: string): MutationClass | null {
  const upper = method.toUpperCase()
  const path = endpoint.split("?")[0].split("#")[0]
  const normalized = path.startsWith("/") ? path : `/${path}`
  const match = TASK_PATH.exec(normalized)
  if (!match) return null
  const [, bulk, rawId, action] = match
  if (bulk) return upper === "POST" ? { kind: "bulk" } : null
  if (rawId === undefined) return upper === "POST" ? { kind: "create" } : null
  const taskId = Number(rawId)
  if (action === "move") return upper === "POST" ? { kind: "move", taskId } : null
  if (action === "restore") return upper === "POST" ? { kind: "restore", taskId } : null
  if (upper === "PATCH") return { kind: "patch", taskId }
  if (upper === "DELETE") return { kind: "delete", taskId }
  return null
}

export function isNetworkError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: string }).name === "TypeError"
}

export function backoffDelayMs(attempt: number): number {
  const safe = Math.max(0, Math.floor(attempt))
  return Math.min(BACKOFF_BASE_MS * 2 ** Math.min(safe, 20), BACKOFF_MAX_MS)
}

export function nextTempId(last: number | null | undefined): number {
  return last !== null && last !== undefined && last < 0 ? last - 1 : -1
}

export function parseBody(body: string | null | undefined): Record<string, unknown> {
  if (!body) return {}
  try {
    const parsed = JSON.parse(body)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function bodyReferencesTempId(body: string | null | undefined): boolean {
  const parsed = parseBody(body)
  for (const key of Object.keys(parsed)) {
    if (!TEMP_ID_KEYS.has(key)) continue
    const value = parsed[key]
    if (typeof value === "number" && value < 0) return true
    if (Array.isArray(value) && value.some((item) => typeof item === "number" && item < 0)) return true
  }
  return false
}

// A mutation that mentions a temporary (negative) id can never succeed on the server directly.
export function referencesTempId(endpoint: string, method: string, body: string | null | undefined): boolean {
  const cls = classifyMutation(method, endpoint)
  if (!cls) return false
  if (cls.taskId !== undefined && cls.taskId < 0) return true
  return bodyReferencesTempId(body)
}

function replaceIds(value: unknown, tempId: number, realId: number): unknown {
  if (value === tempId) return realId
  if (Array.isArray(value)) return value.map((item) => replaceIds(item, tempId, realId))
  return value
}

export function rewriteTempId(entry: QueuedMutation, tempId: number, realId: number): QueuedMutation {
  let endpoint = entry.endpoint
  const cls = classifyMutation(entry.method, entry.endpoint)
  if (cls && cls.taskId === tempId) {
    endpoint = entry.endpoint.replace(`/tasks/${tempId}`, `/tasks/${realId}`)
  }
  let body = entry.body
  if (body && bodyReferencesTempId(body)) {
    const parsed = parseBody(body)
    for (const key of Object.keys(parsed)) {
      if (TEMP_ID_KEYS.has(key)) parsed[key] = replaceIds(parsed[key], tempId, realId)
    }
    body = JSON.stringify(parsed)
  }
  return { ...entry, endpoint, body, taskId: entry.taskId === tempId ? realId : entry.taskId }
}

export function syntheticResult(
  kind: MutationKind,
  input: { body?: string | null; lastTask?: Record<string, unknown> | null; taskId?: number; tempId?: number; now?: string },
): SyntheticResult {
  const body = parseBody(input.body)
  const now = input.now ?? new Date().toISOString()
  if (kind === "patch") {
    const base = input.lastTask ?? { id: input.taskId }
    return { status: 202, body: { ...base, ...body, id: input.taskId ?? (base as { id?: number }).id } }
  }
  if (kind === "create") {
    return {
      status: 202,
      body: {
        content: "",
        project_id: null,
        tags: [],
        priority: null,
        due_date: null,
        repeat_after: null,
        repeat_mode: 0,
        ...body,
        id: input.tempId,
        status: "pending",
        labels: [],
        reminders: [],
        created_at: now,
        updated_at: now,
        is_favorite: false,
      },
    }
  }
  if (kind === "move") {
    if (!input.lastTask) return { status: 202, body: { ok: true, queued: true } }
    const patch: Record<string, unknown> = {}
    if ("bucket_id" in body) patch.bucket_id = body.bucket_id
    if ("kanban_position" in body) patch.kanban_position = body.kanban_position
    return { status: 202, body: { ...input.lastTask, ...patch } }
  }
  if (kind === "restore") {
    if (!input.lastTask) return { status: 202, body: { ok: true, queued: true } }
    return { status: 202, body: { ...input.lastTask, deleted_at: null } }
  }
  if (kind === "bulk") return { status: 202, body: { updated: [], failed: [] } }
  return { status: 202, body: { ok: true, queued: true } }
}

// After a PATCH succeeds the server copy moves forward; later queued PATCHes for the
// same task must carry the new precondition or they would all be rejected with 412.
export function refreshPatchPreconditions(
  entries: QueuedMutation[],
  task: { id: number; updated_at?: unknown },
): QueuedMutation[] {
  if (typeof task.updated_at !== "string") return []
  const changed: QueuedMutation[] = []
  for (const entry of entries) {
    const cls = classifyMutation(entry.method, entry.endpoint)
    if (cls?.kind === "patch" && cls.taskId === task.id && entry.headers["If-Unmodified-Since"] !== undefined) {
      changed.push({ ...entry, headers: { ...entry.headers, "If-Unmodified-Since": task.updated_at } })
    }
  }
  return changed
}

export function errorDetail(payload: unknown, fallback = "Change could not be saved"): string {
  const detail = payload && typeof payload === "object" ? (payload as { detail?: unknown }).detail : undefined
  if (typeof detail === "string" && detail) return detail
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { msg?: unknown }
    if (first && typeof first.msg === "string") return first.msg
  }
  return fallback
}

export function shouldRetryStatus(status: number): boolean {
  return status >= 500 || status === 401 || status === 408 || status === 429
}

export function reconcileSyncedTask<T extends { id: number }>(tasks: T[], detail: TaskSyncDetail): T[] {
  const incoming = detail.task as unknown as T
  const matchId = detail.tempId !== undefined && tasks.some((task) => task.id === detail.tempId) ? detail.tempId : incoming.id
  if (!tasks.some((task) => task.id === matchId)) return tasks
  return tasks.map((task) => (task.id === matchId ? incoming : task))
}
