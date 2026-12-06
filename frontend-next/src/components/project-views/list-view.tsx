"use client"

import { Card, CardContent } from "@/components/ui/card"
import { TaskRow } from "@/components/task-row"
import { Button } from "@/components/ui/button"
import type { Project } from "@/lib/types"
import type { SelectionProps, ViewCommonProps } from "./types"

export function ListView({
  project,
  tasks,
  isFiltered,
  onResetFilters,
  onTaskUpdate,
  onOpenTask,
  selection,
}: ViewCommonProps & { project: Project; selection?: SelectionProps }) {
  const orderedIds = tasks.map((task) => task.id)
  const anySelected = (selection?.selectedIds.size ?? 0) > 0
  return (
    <Card className="w-full min-h-[300px] overflow-hidden border-none shadow-none bg-transparent">
      <CardContent className="p-2 pb-2">
        <div className="flex flex-col gap-0.5">
          {tasks.map((task) => (
            <div key={task.id}>
              <TaskRow
                taskId={task.id}
                title={task.content}
                projectName={null}
                isFavorite={task.is_favorite}
                dueDateStr={task.due_date}
                isRecurring={!!task.repeat_after}
                labels={task.labels}
                editHref={`/tasks/${task.id}`}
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
          ))}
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
        </div>
      </CardContent>
    </Card>
  )
}
