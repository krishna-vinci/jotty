"use client"

import { useState } from "react"
import { CalendarClock, Repeat, Trash2 } from "lucide-react"

import { fetchApiClient } from "@/lib/api-client"
import { useUserPreferences } from "@/components/user-preferences-provider"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import type { Task } from "@/lib/types"
import { formatRepeatRule } from "@/lib/task-schedule"
import { fromDateTimeLocal, toDateTimeLocal } from "@/lib/timezone"
import { Input } from "./ui/input"

interface TaskDetailsProps {
    task: Task | null
    isOpen: boolean
    onClose: () => void
    onTaskUpdate: (task: Task) => void
    onTaskDelete: (taskId: number) => void
}

export function TaskDetails({ task, isOpen, onClose, onTaskUpdate, onTaskDelete }: TaskDetailsProps) {
    const { timezone } = useUserPreferences()
    const [editableTask, setEditableTask] = useState<Task | null>(task)
    const [error, setError] = useState<string | null>(null)

    if (!task || !editableTask) return null

    const handleFieldChange = <K extends keyof Task>(field: K, value: Task[K]) => {
        setEditableTask({ ...editableTask, [field]: value })
    }

    const handleUpdate = async () => {
        try {
            setError(null)
            const res = await fetchApiClient(`/v1/tasks/${editableTask.id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(editableTask)
            });
            if (res.ok) {
                const updated = await res.json();
                onTaskUpdate(updated);
                onClose();
                return
            }
            const message = await res.text()
            setError(message || "Failed to update task")
        } catch (e) {
            console.error("Failed to update task", e);
            setError("Failed to update task")
        }
    };

    const handleDelete = async () => {
        try {
            await fetchApiClient(`/v1/tasks/${task.id}`, { method: "DELETE" });
            onTaskDelete(task.id);
            onClose();
        } catch (e) {
            console.error("Failed to delete task", e);
        }
    }
    
    return (
        <Dialog open={isOpen} onOpenChange={onClose}>
            <DialogContent className="max-w-[600px] p-0 gap-0">
                <DialogTitle className="sr-only">{task.content}</DialogTitle>
                <div className="flex flex-col h-full w-full bg-transparent text-card-foreground p-6 space-y-4">
                    <div className="flex items-start justify-between">
                        <Input 
                            value={editableTask.content} 
                            onChange={(e) => handleFieldChange('content', e.target.value)}
                            className="text-lg font-semibold border-none -ml-3 focus-visible:ring-1"
                        />
                        <div className="flex items-center gap-2 flex-shrink-0 mt-1">
                            <Button variant="ghost" size="icon" onClick={handleDelete} className="text-muted-foreground">
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </div>
                    </div>
                    
                    <div className="rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">
                        Task notes are not available in this build yet.
                    </div>

                    <div className="grid gap-4 rounded-lg border bg-muted/20 p-4 md:grid-cols-2">
                        <div className="space-y-2">
                            <label className="flex items-center gap-2 text-sm font-medium">
                                <CalendarClock className="h-4 w-4 text-muted-foreground" />
                                Due date ({timezone})
                            </label>
                            <Input
                                type="datetime-local"
                                value={toDateTimeLocal(editableTask.due_date, timezone)}
                                onChange={(e) => handleFieldChange("due_date", fromDateTimeLocal(e.target.value, timezone))}
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="flex items-center gap-2 text-sm font-medium">
                                <Repeat className="h-4 w-4 text-muted-foreground" />
                                Repeat rule
                            </label>
                            <Input
                                placeholder="every week"
                                value={editableTask.repeat_rule ?? formatRepeatRule(editableTask.repeat_after) ?? ""}
                                onChange={(e) => handleFieldChange("repeat_rule", e.target.value || null)}
                            />
                            <p className="text-xs text-muted-foreground">Supported: every day, every week, every 2 weeks, every month, every year.</p>
                        </div>
                        <div className="space-y-2">
                            <label className="text-sm font-medium">Start date</label>
                            <Input
                                type="datetime-local"
                                value={toDateTimeLocal(editableTask.start_date, timezone)}
                                onChange={(e) => handleFieldChange("start_date", fromDateTimeLocal(e.target.value, timezone))}
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-sm font-medium">End date</label>
                            <Input
                                type="datetime-local"
                                value={toDateTimeLocal(editableTask.end_date, timezone)}
                                onChange={(e) => handleFieldChange("end_date", fromDateTimeLocal(e.target.value, timezone))}
                            />
                        </div>
                    </div>

                    {error ? (
                        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                            {error}
                        </div>
                    ) : null}

                    <div className="flex justify-end gap-2">
                        <Button variant="ghost" onClick={onClose}>Cancel</Button>
                        <Button onClick={handleUpdate}>Save Changes</Button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}
