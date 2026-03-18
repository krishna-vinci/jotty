export interface Project {
  id: number
  name: string
  description: string | null
  prompt: string | null
  is_persistent: boolean
  is_favorite: boolean
  created_at: string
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
}

export interface DraftTask {
  content: string
  project_name?: string | null
  tags?: string[]
  priority?: number | null
  due_at?: string | null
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

export interface TotpStatus {
  enabled: boolean
  enrolled: boolean
}

export interface TotpEnrollment {
  url: string
  secret: string
}
