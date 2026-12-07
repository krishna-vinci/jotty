import { fetchApiClient } from "@/lib/api-client"
import { readApiError } from "@/lib/api-errors"
import {
  POLL_INTERVAL_MS,
  POLL_MAX_MS,
  createSseParser,
  type ChatConversation,
  type ChatProposal,
  type StreamEvent,
} from "@/lib/chat-stream"

// Chat endpoints are online only. They are not task mutations, so fetchApiClient never queues them.

export interface ChatStatus {
  state: "disabled" | "no_model" | "unavailable" | "ready"
  model: string | null
  is_admin: boolean
}

export interface ConversationSummary {
  id: number
  title: string | null
  updated_at: string
}

const JSON_HEADERS = { "Content-Type": "application/json" }

async function json<T>(response: Response, fallback: string): Promise<T> {
  if (!response.ok) throw await readApiError(response, fallback)
  return (await response.json()) as T
}

export async function getChatStatus() {
  return json<ChatStatus>(await fetchApiClient("/v1/chat/status"), "Could not load the assistant status")
}

export async function listConversations() {
  return json<ConversationSummary[]>(await fetchApiClient("/v1/chat/conversations"), "Could not load chats")
}

export async function createConversation() {
  const response = await fetchApiClient("/v1/chat/conversations", { method: "POST", headers: JSON_HEADERS, body: "{}" })
  return json<ConversationSummary>(response, "Could not start a chat")
}

export async function getConversation(id: number, signal?: AbortSignal) {
  return json<ChatConversation>(await fetchApiClient(`/v1/chat/conversations/${id}`, { signal }), "Could not load the chat")
}

export async function deleteConversation(id: number) {
  const response = await fetchApiClient(`/v1/chat/conversations/${id}`, { method: "DELETE" })
  if (!response.ok) throw await readApiError(response, "Could not delete the chat")
}

/** Opens the SSE stream. The caller inspects the status (409 means a turn is already running). */
export function sendMessage(
  conversationId: number,
  body: { turn_id: string; text: string; project_id?: number },
  signal: AbortSignal,
) {
  return fetchApiClient(`/v1/chat/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
    signal,
  })
}

/** Feeds each SSE event to onEvent. Resolves true when the terminal message event arrived. */
export async function readEventStream(response: Response, onEvent: (event: StreamEvent) => void): Promise<boolean> {
  if (!response.body) return false
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const parse = createSseParser()
  let finished = false
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    for (const event of parse(decoder.decode(value, { stream: true }))) {
      if (event.type === "message") finished = true
      onEvent(event)
    }
  }
  return finished
}

export function applyProposal(id: number, selected: string[]) {
  return fetchApiClient(`/v1/chat/proposals/${id}/apply`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ selected }),
  })
}

export async function dismissProposal(id: number) {
  const response = await fetchApiClient(`/v1/chat/proposals/${id}/dismiss`, { method: "POST" })
  return json<ChatProposal>(response, "Could not dismiss the proposal")
}

export async function transcribe(blob: Blob) {
  const form = new FormData()
  form.append("file", blob, "recording.webm")
  const response = await fetchApiClient("/v1/chat/transcribe", { method: "POST", body: form })
  return (await json<{ text: string }>(response, "Could not transcribe the recording")).text
}

/** Polls the conversation every 2 s until it is not running, for at most 150 s. Null on timeout or abort. */
export async function pollUntilIdle(
  id: number,
  signal: AbortSignal,
  onUpdate: (conversation: ChatConversation) => void,
): Promise<ChatConversation | null> {
  const deadline = Date.now() + POLL_MAX_MS
  while (!signal.aborted && Date.now() < deadline) {
    await new Promise((resolve) => window.setTimeout(resolve, POLL_INTERVAL_MS))
    if (signal.aborted) return null
    try {
      const conversation = await getConversation(id, signal)
      onUpdate(conversation)
      if (!conversation.running) return conversation
    } catch {
      // a failed poll is retried until the deadline
    }
  }
  return null
}
