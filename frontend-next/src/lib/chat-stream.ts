// Pure chat logic: SSE parsing, message reducer, proposal selection rules and labels.

export interface ChatTaskRef {
  id: number | null
  content: string
}

export interface ProposalChange {
  field: string
  before: unknown
  after: unknown
}

export interface ProposalRow {
  key: string
  parent_key: string | null
  kind: "create" | "update" | "delete"
  task_id: number | null
  title: string
  project_name: string | null
  in_new_project: boolean
  available: boolean
  changes: ProposalChange[]
  warning: string | null
}

export type ProposalStatus = "pending" | "applied" | "dismissed" | "needs_review" | "superseded"

export interface ChatProposal {
  id: number
  status: ProposalStatus
  summary: string
  new_project: { name: string } | null
  rows: ProposalRow[]
  result: { project_id: number | null; tasks: { key: string; id: number; content: string; deleted: boolean }[] } | null
  error: string | null
}

export interface ChatMessage {
  id: number
  turn_id: string
  role: "user" | "assistant"
  text: string
  status: "running" | "done" | "stopped" | "error"
  error: string | null
  tasks: ChatTaskRef[]
  proposal: ChatProposal | null
  created_at: string
  /** Client only: the status line shown while a tool runs. */
  toolLabel?: string | null
  /** Client only: never persisted by the server (failed before the stream started). */
  local?: boolean
}

export interface ChatConversation {
  id: number
  title: string | null
  updated_at: string
  running: boolean
  messages: ChatMessage[]
}

export type StreamEvent =
  | { type: "start"; user_message: ChatMessage; assistant_message: ChatMessage }
  | { type: "text"; delta: string }
  | { type: "tool"; name: string; label: string }
  | { type: "message"; message: ChatMessage }

export const POLL_INTERVAL_MS = 2000
export const POLL_MAX_MS = 150_000

/** Incremental SSE parser: tolerates split chunks, CRLF and comment lines. */
export function createSseParser() {
  let buffer = ""
  return (chunk: string): StreamEvent[] => {
    buffer += chunk
    const events: StreamEvent[] = []
    for (;;) {
      const match = /\r\n\r\n|\n\n|\r\r/.exec(buffer)
      if (!match) break
      const block = buffer.slice(0, match.index)
      buffer = buffer.slice(match.index + match[0].length)
      const data = block
        .split(/\r\n|\n|\r/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n")
      if (!data) continue
      try {
        const parsed: unknown = JSON.parse(data)
        if (parsed && typeof parsed === "object" && typeof (parsed as { type?: unknown }).type === "string") {
          events.push(parsed as StreamEvent)
        }
      } catch {
        // a malformed event is skipped; the final message event carries the truth
      }
    }
    return events
  }
}

function upsert(messages: ChatMessage[], next: ChatMessage): ChatMessage[] {
  const index = messages.findIndex((item) => item.id === next.id || (item.turn_id === next.turn_id && item.role === next.role))
  if (index === -1) return [...messages, next]
  return messages.map((item, position) => (position === index ? next : item))
}

export function reduceStreamEvent(messages: ChatMessage[], event: StreamEvent): ChatMessage[] {
  if (event.type === "start") {
    return upsert(upsert(messages, event.user_message), event.assistant_message)
  }
  if (event.type === "message") {
    const incoming = event.message
    let next = upsert(messages, { ...incoming, toolLabel: null })
    if (incoming.proposal) {
      next = next.map((item) =>
        item.id !== incoming.id && item.proposal?.status === "pending"
          ? { ...item, proposal: { ...item.proposal, status: "superseded" as const } }
          : item,
      )
    }
    return next
  }
  const index = messages.map((item) => item.role === "assistant" && item.status === "running").lastIndexOf(true)
  if (index === -1) return messages
  return messages.map((item, position) => {
    if (position !== index) return item
    return event.type === "text"
      ? { ...item, text: item.text + event.delta, toolLabel: null }
      : { ...item, toolLabel: event.label }
  })
}

export function markRunningStopped(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((item) =>
    item.role === "assistant" && item.status === "running" ? { ...item, status: "stopped" as const, toolLabel: null } : item,
  )
}

export function newTurnId(): string {
  const source = (globalThis as { crypto?: Crypto }).crypto
  if (source?.randomUUID) return source.randomUUID()
  const bytes = new Uint8Array(16)
  if (source?.getRandomValues) source.getRandomValues(bytes)
  else for (let index = 0; index < 16; index += 1) bytes[index] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// ---- proposal selection ----

/** Keys selected when a card opens: every available row. */
export function defaultSelection(rows: ProposalRow[]): Set<string> {
  return new Set(rows.filter((row) => row.available).map((row) => row.key))
}

/** A parent toggles its children with it; checking a child checks its parent. */
export function toggleRow(rows: ProposalRow[], selected: Set<string>, key: string): Set<string> {
  const row = rows.find((item) => item.key === key)
  if (!row || !row.available) return selected
  const next = new Set(selected)
  if (next.has(key)) {
    next.delete(key)
    for (const child of rows) if (child.parent_key === key) next.delete(child.key)
  } else {
    next.add(key)
    for (const child of rows) if (child.parent_key === key && child.available) next.add(child.key)
    if (row.parent_key) next.add(row.parent_key)
  }
  return next
}

/** Selected keys in card order, as the apply request needs them. */
export function selectedKeys(rows: ProposalRow[], selected: Set<string>): string[] {
  return rows.filter((row) => row.available && selected.has(row.key)).map((row) => row.key)
}

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** The primary button text: the real effects of the current selection. */
export function applyLabel(proposal: Pick<ChatProposal, "new_project" | "rows">, selected: Set<string>): string {
  const chosen = proposal.rows.filter((row) => row.available && selected.has(row.key))
  const creates = chosen.filter((row) => row.kind === "create").length
  const updates = chosen.filter((row) => row.kind === "update").length
  const deletes = chosen.filter((row) => row.kind === "delete").length
  const project = !!proposal.new_project && chosen.some((row) => row.in_new_project)
  const parts: string[] = []
  if (project || creates) {
    parts.push(`create ${[project ? "1 project" : "", creates ? plural(creates, "task") : ""].filter(Boolean).join(" and ")}`)
  }
  if (updates) parts.push(`update ${plural(updates, "task")}`)
  if (deletes) parts.push(`move ${plural(deletes, "task")} to Trash`)
  if (!parts.length) return "Nothing selected"
  const text = parts.join(", ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// ---- change display ----

export const FIELD_LABELS: Record<string, string> = {
  title: "Title",
  description: "Notes",
  project: "Project",
  due_date: "Due date",
  priority: "Priority",
  status: "Status",
  labels: "Labels",
  reminders: "Reminders",
  repeat_rule: "Repeats",
  parent: "Parent task",
}

export function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field.replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase())
}

const STATUS_LABELS: Record<string, string> = { pending: "Open", completed: "Completed", draft: "Draft" }
const PRIORITY_LABELS = ["", "P1 Low", "P2 Normal", "P3 Important", "P4 High", "P5 Critical"]
const DATE_FIELDS = new Set(["due_date", "reminders"])

/** Readable value for a change; dates are formatted by the caller in the user's time zone. */
export function formatChangeValue(field: string, value: unknown, formatDate: (iso: string) => string | null): string {
  if (value === null || value === undefined || value === "") return "none"
  if (Array.isArray(value)) return value.length ? value.map((item) => formatChangeValue(field, item, formatDate)).join(", ") : "none"
  if (typeof value === "string" && DATE_FIELDS.has(field)) return formatDate(value) ?? value
  if (field === "status" && typeof value === "string") return STATUS_LABELS[value] ?? value
  if (field === "priority" && typeof value === "number") return PRIORITY_LABELS[value] || `P${value}`
  if (typeof value === "object") return JSON.stringify(value)
  return String(value)
}
