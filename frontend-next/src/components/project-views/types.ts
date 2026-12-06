import type { Task } from "@/lib/types"

export type ProjectViewId = "list" | "table" | "gantt" | "kanban"

export type TaskPatch = Partial<
  Pick<Task, "status" | "start_date" | "end_date" | "due_date" | "priority" | "is_favorite">
>

export type TaskUpdateHandler = (id: number, patch: TaskPatch) => void | Promise<void>

export interface ViewCommonProps {
  tasks: Task[]
  isFiltered: boolean
  onResetFilters: () => void
  onTaskUpdate: TaskUpdateHandler
  onOpenTask: (task: Task) => void
}

export interface SelectionProps {
  selectedIds: Set<number>
  onSelect: (id: number, opts: { shift: boolean; orderedIds: number[] }) => void
  onSelectMany: (ids: number[], selected: boolean) => void
}
