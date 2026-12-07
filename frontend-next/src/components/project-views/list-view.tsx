"use client"

import { useMemo, useState } from "react"
import { ChevronRight } from "lucide-react"

import { CompletedSection, useCompletedState } from "@/components/completed-section"
import { Card, CardContent } from "@/components/ui/card"
import { TaskRow } from "@/components/task-row"
import { Button } from "@/components/ui/button"
import { splitCompleted } from "@/lib/completed-tasks"
import { cn } from "@/lib/utils"
import type { Project, Task } from "@/lib/types"
import type { SelectionProps, ViewCommonProps } from "./types"
import { useReportVisible } from "./use-report-visible"

const INDENT_PX = 24
const MAX_DEPTH = 8

interface FlatRow {
  task: Task
  depth: number
  childCount: number
  expanded: boolean
}

function flattenTasks(tasks: Task[], collapsed: Set<number>): { rows: FlatRow[]; anyNested: boolean } {
  const visibleIds = new Set(tasks.map((task) => task.id))
  const children = new Map<number, Task[]>()
  const roots: Task[] = []
  for (const task of tasks) {
    if (task.parent_id != null && task.parent_id !== task.id && visibleIds.has(task.parent_id)) {
      const list = children.get(task.parent_id) ?? []
      list.push(task)
      children.set(task.parent_id, list)
    } else {
      roots.push(task)
    }
  }

  const rows: FlatRow[] = []
  const seen = new Set<number>()
  const walk = (task: Task, depth: number) => {
    if (seen.has(task.id)) return
    seen.add(task.id)
    const kids = children.get(task.id) ?? []
    const expanded = !collapsed.has(task.id)
    rows.push({ task, depth, childCount: kids.length, expanded })
    if (expanded && depth < MAX_DEPTH) {
      for (const kid of kids) walk(kid, depth + 1)
    }
  }
  for (const root of roots) walk(root, 0)
  return { rows, anyNested: children.size > 0 }
}

export function ListView({
  project,
  tasks,
  allTasks,
  isFiltered,
  onResetFilters,
  onTaskUpdate,
  onOpenTask,
  selection,
}: ViewCommonProps & { project: Project; selection?: SelectionProps; allTasks?: Task[] }) {
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set())
  const completedState = useCompletedState()
  const { open, completed } = useMemo(() => splitCompleted(tasks), [tasks])
  const visibleCompleted = useMemo(
    () => (completedState.open ? completed.slice(0, completedState.shown) : []),
    [completed, completedState.open, completedState.shown]
  )
  const openFlat = useMemo(() => flattenTasks(open, collapsed), [open, collapsed])
  const completedFlat = useMemo(() => flattenTasks(visibleCompleted, collapsed), [visibleCompleted, collapsed])
  const anyNested = openFlat.anyNested || completedFlat.anyNested
  const titles = useMemo(() => new Map((allTasks ?? tasks).map((task) => [task.id, task.content])), [allTasks, tasks])
  const orderedIds = [...openFlat.rows, ...completedFlat.rows].map((row) => row.task.id)
  const anySelected = (selection?.selectedIds.size ?? 0) > 0
  useReportVisible(selection, orderedIds)

  const toggleCollapsed = (id: number) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const renderRow = ({ task, depth, childCount, expanded }: FlatRow) => (
    <div key={task.id} className="flex items-center" style={{ paddingLeft: depth * INDENT_PX }}>
      {anyNested ? (
        childCount > 0 ? (
          <button
            type="button"
            aria-label={expanded ? `Collapse subtasks of ${task.content}` : `Expand subtasks of ${task.content}`}
            aria-expanded={expanded}
            onClick={() => toggleCollapsed(task.id)}
            className="flex h-6 w-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronRight className={cn("h-4 w-4 transition-transform", expanded && "rotate-90")} />
          </button>
        ) : (
          <span className="w-5 shrink-0" aria-hidden="true" />
        )
      ) : null}
      <div className="min-w-0 flex-1">
        <TaskRow
          taskId={task.id}
          title={task.content}
          projectName={null}
          isFavorite={task.is_favorite}
          dueDateStr={task.due_date}
          isRecurring={!!task.repeat_after}
          labels={task.labels}
          editHref={`/tasks/${task.id}`}
          subtaskCount={task.subtask_count}
          subtaskDoneCount={task.subtask_done_count}
          blockedByCount={task.blocked_by_count}
          subtaskOf={depth === 0 && task.parent_id != null ? titles.get(task.parent_id) : undefined}
          selection={
            selection
              ? {
                  selected: selection.selectedIds.has(task.id),
                  anySelected,
                  onSelect: (shift) => selection.onSelect(task.id, { shift, orderedIds }),
                }
              : undefined
          }
          checked={task.status === "completed"}
          onClick={() => onOpenTask(task)}
          onCheckedChange={(checked) => void onTaskUpdate(task.id, { status: checked ? "completed" : "pending" })}
          onFavorite={(favorite) => void onTaskUpdate(task.id, { is_favorite: favorite })}
        />
      </div>
    </div>
  )

  return (
    <Card className="w-full min-h-[300px] overflow-hidden border-none shadow-none bg-transparent">
      <CardContent className="p-2 pb-2">
        <div className="flex flex-col gap-0.5">
          {openFlat.rows.map(renderRow)}
          {tasks.length === 0 && (
            <div className="flex flex-col items-center gap-3 py-10 text-center text-muted-foreground">
              {isFiltered ? (
                <>
                  <p>No tasks match these filters</p>
                  <Button type="button" variant="outline" size="sm" onClick={onResetFilters}>
                    Reset
                  </Button>
                </>
              ) : (
                <p>No tasks yet in {project.name}!</p>
              )}
            </div>
          )}
          <CompletedSection state={completedState} total={completed.length} className="mt-2">
            {completedFlat.rows.map(renderRow)}
          </CompletedSection>
        </div>
      </CardContent>
    </Card>
  )
}
