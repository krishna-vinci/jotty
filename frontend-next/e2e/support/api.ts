import { request, type APIRequestContext } from "@playwright/test"

import { BACKEND_URL, USERS, assertIsolatedStack, type UserKey } from "./env"

export interface ApiTask {
  id: number
  content: string
  status: string
  priority: number | null
  project_id: number | null
  bucket_id: number | null
  start_date: string | null
  end_date: string | null
  due_date: string | null
  updated_at: string
  deleted_at?: string | null
  labels?: { id: number; title: string }[]
}

/** Authenticated API helper talking straight to the isolated backend with a bearer token. */
export class Api {
  private constructor(private readonly ctx: APIRequestContext) {}

  static async as(user: UserKey): Promise<Api> {
    assertIsolatedStack()
    const anonymous = await request.newContext({ baseURL: BACKEND_URL })
    const login = await anonymous.post("/v1/auth/login", { data: USERS[user] })
    if (!login.ok()) throw new Error(`API login failed for ${user}: ${login.status()}`)
    const { token } = (await login.json()) as { token: string }
    await anonymous.dispose()
    const ctx = await request.newContext({
      baseURL: BACKEND_URL,
      extraHTTPHeaders: { Authorization: `Bearer ${token}` },
    })
    return new Api(ctx)
  }

  async get<T>(path: string): Promise<T> {
    const response = await this.ctx.get(`/v1${path}`)
    if (!response.ok()) throw new Error(`GET ${path} -> ${response.status()}`)
    return (await response.json()) as T
  }

  async send<T>(method: "post" | "patch" | "put" | "delete", path: string, data?: unknown): Promise<T> {
    const response = await this.ctx[method](`/v1${path}`, { data })
    if (!response.ok()) throw new Error(`${method.toUpperCase()} ${path} -> ${response.status()} ${await response.text()}`)
    return (await response.json()) as T
  }

  task(id: number) {
    return this.get<ApiTask>(`/tasks/${id}`)
  }

  tasks(projectId: number) {
    return this.get<ApiTask[]>(`/tasks?project_id=${projectId}`)
  }

  trash() {
    return this.get<ApiTask[]>("/trash")
  }

  dispose() {
    return this.ctx.dispose()
  }
}

export function dayKey(value: string | null | undefined): string | null {
  if (!value) return null
  return new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`).toISOString().slice(0, 10)
}

export function daysBetween(from: string | null, to: string | null): number {
  const a = dayKey(from)
  const b = dayKey(to)
  if (!a || !b) throw new Error("Missing date")
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)
}
