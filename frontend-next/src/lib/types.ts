export interface Project {
  id: number
  name: string
  description: string | null
  prompt: string | null
  is_persistent: boolean
  is_favorite: boolean
  created_at: string
  color: string | null
  archived_at: string | null
}

export interface Label {
  id: number
  title: string
  description: string | null
  hex_color: string | null
  owner_id: number
  created_at: string
  updated_at: string
}

export interface TaskReminder {
  id: number
  task_id: number
  reminder: string
  relative_period: number | null
  relative_to: string | null
}

export interface Task {
  id: number
  content: string
  status: "draft" | "pending" | "completed"
  project_id: number | null
  tags: string[]
  priority: number | null
  due_date: string | null
  repeat_after: number | null
  repeat_mode: number
  repeat_rule?: string | null
  start_date?: string | null
  end_date?: string | null
  is_favorite: boolean
  created_at: string
  updated_at: string
  description?: string | null
  is_subscribed?: boolean
  labels?: Label[]
  reminders?: TaskReminder[]
  bucket_id?: number | null
  kanban_position?: number | null
  deleted_at?: string | null
  parent_id?: number | null
  subtask_count?: number
  subtask_done_count?: number
  blocked_by_count?: number
}

export type TaskEventKind =
  | "created"
  | "updated"
  | "moved"
  | "deleted"
  | "restored"
  | "relation_added"
  | "relation_removed"

export interface TaskEvent {
  id: number
  task_id: number
  kind: TaskEventKind
  changes: Record<string, [unknown, unknown]>
  created_at: string
  actor: { id: number; username: string } | null
}

export interface KanbanBucket {
  id: number
  project_id: number
  title: string
  position: number
  limit: number
  is_default: boolean
  is_done: boolean
}

export interface DraftTask {
  content: string
  project_name?: string | null
  tags?: string[]
  priority?: number | null
  due_at?: string | null
  reminder_times?: string[]
  repeat_rule?: string | null
}

export interface BackupSnapshot {
  id: number
  created_at: string
}

export interface UserProfile {
  id: number
  username: string
  email: string
  is_admin: boolean
  timezone: string
}

export interface TelegramSettings {
  configured: boolean
  token_source: "settings" | "env" | null
  bot_username: string | null
  bot_state: "off" | "connecting" | "ok" | "error"
  bot_error: string | null
  can_manage_instance: boolean
  linked: boolean
  telegram_chat_id: string | null
  telegram_username: string | null
  telegram_linked_at: string | null
  notifications_enabled: boolean
  reminder_notifications: boolean
  subscription_notifications: boolean
  daily_digest_enabled: boolean
  digest_time: string
  quiet_hours_start: string | null
  quiet_hours_end: string | null
  timezone: string
}

export interface TelegramLinkTokenResponse {
  link_code: string
  expires_at: string
  bot_username: string | null
  link_url: string | null
}

export interface TelegramChatIdResponse {
  expires_at: string
}

export interface TelegramDigestResponse {
  delivered: boolean
  detail: string
}

export interface TotpStatus {
  enabled: boolean
  enrolled: boolean
}

export interface TotpEnrollment {
  url: string
  secret: string
}

export interface SavedFilterCriteria {
  search: string
  show_done: boolean
  priority: number | null
  label_ids: number[]
  project_ids: number[]
  due_from: string | null
  due_to: string | null
}

export interface SavedFilter {
  id: number
  title: string
  filters: Partial<SavedFilterCriteria>
  created_at: string
  updated_at: string
}

export interface NotificationItem {
  id: number
  kind: string
  task_id: number
  task_title: string
  created_at: string
  unread: boolean
}

export interface NotificationFeed {
  items: NotificationItem[]
  unread_count: number
}

export interface SearchResults {
  tasks: Task[]
  projects: Project[]
  labels: Label[]
}

export type RelationKind = "subtask" | "parent" | "blocks" | "blocked_by" | "related"

export interface TaskSummary {
  relation_id: number
  id: number
  content: string
  status: Task["status"] | null
  project_id: number | null
  due_date: string | null
}

export interface TaskRelations {
  parent: TaskSummary | null
  subtasks: TaskSummary[]
  blocks: TaskSummary[]
  blocked_by: TaskSummary[]
  related: TaskSummary[]
}
