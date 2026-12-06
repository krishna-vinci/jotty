"use client"

import { Card, CardContent } from "@/components/ui/card"
import type { Project, Task } from "@/lib/types"
import type { TaskUpdateHandler } from "./types"

export interface KanbanViewProps {
  project: Project
  tasks: Task[]
  onTaskUpdate: TaskUpdateHandler
  onOpenTask: (task: Task) => void
}

export function KanbanView(props: KanbanViewProps) {
  return (
    <Card className="w-full border-dashed shadow-none" data-project-id={props.project.id}>
      <CardContent className="flex min-h-[200px] items-center justify-center p-6 text-sm text-muted-foreground">
        Kanban board loading...
      </CardContent>
    </Card>
  )
}
