import { toast } from "sonner"

import {
  POLL_INTERVAL_MS,
  backoffDelayMs,
  classifyMutation,
  errorDetail,
  nextTempId,
  refreshPatchPreconditions,
  rewriteTempId,
  shouldRetryStatus,
  syntheticResult,
  type MutationClass,
  type QueuedMutation,
  type TaskSyncDetail,
} from "@/lib/offline-queue-core"

export const QUEUE_CHANGED_EVENT = "jotty:queue-changed"
export const TASK_SYNCED_EVENT = "jotty:task-synced"
export const CLEAR_DATA_MESSAGE = "jotty:clear-data"

const DB_NAME = "jotty-offline"
const DB_VERSION = 1
const MUTATIONS = "mutations"
const TASKS = "tasks"
const META = "meta"
const TEMP_ID_KEY = "tempId"

type TaskRecord = Record<string, unknown> & { id: number }

const memoryTasks = new Map<number, TaskRecord>()
let dbPromise: Promise<IDBDatabase | null> | null = null
let replaying = false
let failures = 0
let timer: ReturnType<typeof setTimeout> | null = null
let started = false

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null)
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION)
        request.onupgradeneeded = () => {
          const db = request.result
          if (!db.objectStoreNames.contains(MUTATIONS)) db.createObjectStore(MUTATIONS, { keyPath: "id", autoIncrement: true })
          if (!db.objectStoreNames.contains(TASKS)) db.createObjectStore(TASKS, { keyPath: "id" })
          if (!db.objectStoreNames.contains(META)) db.createObjectStore(META)
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => resolve(null)
        request.onblocked = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  }
  return dbPromise
}

function wrap<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function withStore<T>(
  name: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => Promise<T>,
  fallback: T,
): Promise<T> {
  try {
    const db = await openDb()
    if (!db) return fallback
    const tx = db.transaction(name, mode)
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
    const result = await run(tx.objectStore(name))
    await done
    return result
  } catch {
    return fallback
  }
}

async function listMutations(): Promise<QueuedMutation[]> {
  const rows = await withStore<QueuedMutation[]>(MUTATIONS, "readonly", (store) => wrap(store.getAll()), [])
  return rows.sort((a, b) => (a.id ?? 0) - (b.id ?? 0))
}

async function putMutation(entry: QueuedMutation): Promise<void> {
  await withStore(MUTATIONS, "readwrite", async (store) => { await wrap(store.put(entry)) }, undefined)
}

async function deleteMutation(id: number): Promise<void> {
  await withStore(MUTATIONS, "readwrite", async (store) => { await wrap(store.delete(id)) }, undefined)
}

async function addMutation(entry: QueuedMutation): Promise<void> {
  await withStore(MUTATIONS, "readwrite", async (store) => { await wrap(store.add(entry)) }, undefined)
}

export async function getQueueCount(): Promise<number> {
  return withStore(MUTATIONS, "readonly", (store) => wrap(store.count()), 0)
}

async function emitQueueChanged(): Promise<void> {
  if (typeof window === "undefined") return
  const count = await getQueueCount()
  window.dispatchEvent(new CustomEvent(QUEUE_CHANGED_EVENT, { detail: { count } }))
}

function emitTaskSynced(detail: TaskSyncDetail) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(TASK_SYNCED_EVENT, { detail }))
}

async function readSnapshot(id: number): Promise<TaskRecord | null> {
  const cached = memoryTasks.get(id)
  if (cached) return cached
  const stored = await withStore<TaskRecord | undefined>(TASKS, "readonly", (store) => wrap(store.get(id)), undefined)
  if (stored) memoryTasks.set(id, stored)
  return stored ?? null
}

async function writeSnapshot(task: TaskRecord): Promise<void> {
  memoryTasks.set(task.id, task)
  await withStore(TASKS, "readwrite", async (store) => { await wrap(store.put(task)) }, undefined)
}

async function dropSnapshot(id: number): Promise<void> {
  memoryTasks.delete(id)
  await withStore(TASKS, "readwrite", async (store) => { await wrap(store.delete(id)) }, undefined)
}

function looksLikeTask(value: unknown): value is TaskRecord {
  return !!value && typeof value === "object" && typeof (value as TaskRecord).id === "number" && typeof (value as TaskRecord).content === "string"
}

// Keeps the last known server copy of each task so queued edits can be merged and preconditioned.
export async function rememberTasksFrom(response: Response): Promise<void> {
  try {
    if (!response.ok || response.status !== 200) return
    const payload: unknown = await response.clone().json()
    if (Array.isArray(payload)) {
      for (const item of payload.slice(0, 500)) if (looksLikeTask(item)) await writeSnapshot(item)
    } else if (looksLikeTask(payload)) {
      await writeSnapshot(payload)
    }
  } catch {
    // Snapshotting is best effort and must never affect the caller.
  }
}

/**
 * Seeds the snapshot store from server-rendered tasks so a queued PATCH carries If-Unmodified-Since
 * without a prior API read. Online renders are fresh and replace older snapshots (except for tasks with
 * queued changes); offline renders come from a possibly stale page cache and only fill gaps.
 */
export async function seedTaskSnapshots(tasks: unknown[]): Promise<void> {
  try {
    const online = typeof navigator === "undefined" || navigator.onLine !== false
    const queued = new Set((await listMutations()).map((entry) => entry.taskId))
    for (const item of tasks.slice(0, 500)) {
      if (!looksLikeTask(item) || queued.has(item.id)) continue
      if (!online && (await readSnapshot(item.id))) continue
      await writeSnapshot(item)
    }
  } catch {
    // Snapshotting is best effort and must never affect the page.
  }
}

async function allocateTempId(): Promise<number> {
  const last = await withStore<number | undefined>(META, "readonly", (store) => wrap(store.get(TEMP_ID_KEY)), undefined)
  const next = nextTempId(last)
  await withStore(META, "readwrite", async (store) => { await wrap(store.put(next, TEMP_ID_KEY)) }, undefined)
  return next
}

function toRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {}
  headers.forEach((value, key) => {
    if (key.toLowerCase() !== "authorization") out[key] = value
  })
  return out
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "X-Jotty-Queued": "1" },
  })
}

export async function enqueueMutation(
  cls: MutationClass,
  method: string,
  endpoint: string,
  options: RequestInit,
  headers: Headers,
): Promise<Response> {
  const body = typeof options.body === "string" ? options.body : null
  const entry: QueuedMutation = {
    method: method.toUpperCase(),
    endpoint,
    body,
    headers: toRecord(headers),
    createdAt: Date.now(),
    taskId: cls.taskId,
  }
  let lastTask: TaskRecord | null = null
  if (cls.taskId !== undefined && (cls.kind === "patch" || cls.kind === "move" || cls.kind === "restore")) {
    lastTask = await readSnapshot(cls.taskId)
  }
  if (cls.kind === "patch" && cls.taskId !== undefined) {
    if (lastTask && typeof lastTask.updated_at === "string" && cls.taskId > 0) {
      entry.headers["If-Unmodified-Since"] = lastTask.updated_at
    }
  }
  if (cls.kind === "create") entry.tempId = await allocateTempId()

  await addMutation(entry)
  const result = syntheticResult(cls.kind, { body, lastTask, taskId: cls.taskId, tempId: entry.tempId })
  if (cls.kind === "patch" || cls.kind === "create" || (lastTask && (cls.kind === "move" || cls.kind === "restore"))) {
    const snapshot = result.body as TaskRecord
    if (typeof snapshot.id === "number") await writeSnapshot(lastTask && cls.kind !== "create" ? { ...snapshot, updated_at: lastTask.updated_at } : snapshot)
  }
  await emitQueueChanged()
  schedule(POLL_INTERVAL_MS)
  if (typeof navigator !== "undefined" && navigator.onLine !== false) void replayQueue()
  return jsonResponse(result.status, result.body)
}

function authHeaders(): Record<string, string> {
  if (typeof document === "undefined") return {}
  const match = document.cookie.match(/(^| )jotty_token=([^;]+)/)
  return match ? { Authorization: `Bearer ${match[2]}` } : {}
}

function apiUrl(endpoint: string): string {
  const base = process.env.NEXT_PUBLIC_API_URL || "/api"
  return `${base}${endpoint.startsWith("/") ? endpoint : `/${endpoint}`}`
}

function schedule(delay: number) {
  if (typeof window === "undefined") return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void replayQueue()
  }, delay)
}

async function rewriteLater(tempId: number, realId: number): Promise<void> {
  const rows = await listMutations()
  for (const row of rows) {
    const rewritten = rewriteTempId(row, tempId, realId)
    if (rewritten.endpoint !== row.endpoint || rewritten.body !== row.body) await putMutation(rewritten)
  }
}

async function refreshLaterPreconditions(task: TaskRecord): Promise<void> {
  const rows = await listMutations()
  for (const changed of refreshPatchPreconditions(rows, task)) await putMutation(changed)
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

const USER_KEY_STORAGE = "jotty:user-key"
let gateResolve: (() => void) | null = null
let gate: Promise<void> | null = null

// Replay waits briefly for the account check so one login never replays another login's queue.
function userGate(): Promise<void> {
  if (!gate) {
    gate = new Promise<void>((resolve) => {
      gateResolve = resolve
      setTimeout(resolve, 3000)
    })
  }
  return gate
}

export async function reconcileQueueUser(userKey: string): Promise<void> {
  try {
    let previous: string | null = null
    try { previous = localStorage.getItem(USER_KEY_STORAGE) } catch { /* storage unavailable */ }
    if (previous && previous !== userKey) await clearOfflineStores()
    try { localStorage.setItem(USER_KEY_STORAGE, userKey) } catch { /* storage unavailable */ }
  } finally {
    userGate()
    gateResolve?.()
  }
}

export async function replayQueue(): Promise<void> {
  if (typeof window === "undefined" || replaying) return
  if (navigator.onLine === false) return
  replaying = true
  await userGate()
  let retryDelay: number | null = null
  try {
    for (;;) {
      const [entry] = await listMutations()
      if (!entry || entry.id === undefined) break
      let response: Response
      try {
        response = await fetch(apiUrl(entry.endpoint), {
          method: entry.method,
          headers: { ...entry.headers, ...authHeaders() },
          body: entry.body ?? undefined,
        })
      } catch {
        retryDelay = backoffDelayMs(failures++)
        break
      }

      if (shouldRetryStatus(response.status)) {
        retryDelay = backoffDelayMs(failures++)
        break
      }
      failures = 0

      if (response.ok) {
        const payload = await readJson(response)
        const cls = classifyMutation(entry.method, entry.endpoint)
        if (cls?.kind === "create" && looksLikeTask(payload) && entry.tempId !== undefined) {
          await rewriteLater(entry.tempId, payload.id)
          await dropSnapshot(entry.tempId)
          await writeSnapshot(payload)
          emitTaskSynced({ tempId: entry.tempId, task: payload })
        } else if (cls?.kind === "patch" && looksLikeTask(payload)) {
          await writeSnapshot(payload)
          await refreshLaterPreconditions(payload)
          emitTaskSynced({ task: payload })
        }
        await deleteMutation(entry.id)
      } else if (response.status === 412) {
        const payload = await readJson(response)
        const task = (payload as { task?: unknown } | null)?.task
        await deleteMutation(entry.id)
        if (looksLikeTask(task)) {
          await writeSnapshot(task)
          await refreshLaterPreconditions(task)
          toast.warning(`A change to "${task.content}" was skipped because it was edited elsewhere`)
          emitTaskSynced({ task })
        } else {
          toast.warning("A change was skipped because it was edited elsewhere")
        }
      } else {
        const payload = await readJson(response)
        await deleteMutation(entry.id)
        toast.error(errorDetail(payload))
      }
      await emitQueueChanged()
    }
  } finally {
    replaying = false
    await emitQueueChanged()
    if ((await getQueueCount()) > 0) schedule(retryDelay ?? POLL_INTERVAL_MS)
  }
}

export function startOfflineQueue(): () => void {
  if (typeof window === "undefined" || started) return () => {}
  started = true
  const onOnline = () => { failures = 0; void replayQueue() }
  window.addEventListener("online", onOnline)
  void emitQueueChanged()
  void replayQueue()
  return () => {
    window.removeEventListener("online", onOnline)
    started = false
  }
}

async function clearOfflineStores(): Promise<void> {
  memoryTasks.clear()
  failures = 0
  for (const name of [MUTATIONS, TASKS, META]) {
    await withStore(name, "readwrite", async (store) => { await wrap(store.clear()) }, undefined)
  }
  await emitQueueChanged()
}

export async function clearOfflineData(): Promise<void> {
  try { localStorage.removeItem(USER_KEY_STORAGE) } catch { /* storage unavailable */ }
  memoryTasks.clear()
  failures = 0
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  try {
    if ("serviceWorker" in navigator) {
      const registration = await navigator.serviceWorker.getRegistration("/")
      registration?.active?.postMessage({ type: CLEAR_DATA_MESSAGE })
    }
  } catch {
    // The worker caches are best effort; the queue is still cleared below.
  }
  await clearOfflineStores()
}

