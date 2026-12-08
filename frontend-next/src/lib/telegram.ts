import { fetchApiClient } from "@/lib/api-client"
import type { TelegramSettings } from "@/lib/types"

const BASE = "/v1/notifications/telegram"

type ValidationItem = { msg?: unknown }

/** Turns an error response into one readable sentence, never raw JSON. */
export async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown }
    const detail = body?.detail
    if (typeof detail === "string" && detail.trim()) return detail
    if (Array.isArray(detail)) {
      const messages = (detail as ValidationItem[])
        .map((item) => (typeof item?.msg === "string" ? item.msg.replace(/^Value error,\s*/i, "") : ""))
        .filter(Boolean)
      if (messages.length) return messages.join(" ")
    }
  } catch {
    // fall through to the generic sentence
  }
  return `Something went wrong (error ${response.status}). Try again.`
}

export function errorMessage(error: unknown): string {
  if (error instanceof TelegramRequestError) return error.message
  return "Could not reach Jotty. Check your connection and try again."
}

export class TelegramRequestError extends Error {}

export async function telegramRequest<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await fetchApiClient(`${BASE}${path}`, {
    method: init?.method,
    headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  })
  if (!response.ok) throw new TelegramRequestError(await readError(response))
  return (await response.json()) as T
}

export function loadTelegramStatus() {
  return telegramRequest<TelegramSettings>("")
}

export function normalizeTime(value: string | null | undefined): string {
  return value ? value.slice(0, 5) : ""
}

export function botLink(username: string) {
  return `https://t.me/${username.replace(/^@/, "")}`
}
