"use client"

import { useMemo, useState } from "react"
import { Check, CheckCheck, Pencil, Trash2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useUserPreferences } from "@/components/user-preferences-provider"
import { formatDateTimeInTimeZone } from "@/lib/timezone"
import type { DraftTask } from "@/lib/types"

type EditableDraft = Required<Pick<DraftTask, "content">> & {
  project_name: string | null
  tags: string[]
  priority: number | null
  due_at: string | null
  reminder_times: string[]
  repeat_rule: string | null
  selected: boolean
  editing: boolean
}

interface DraftReviewCardProps {
  summary: string | null
  tasks: DraftTask[]
  onConfirm: (tasks: DraftTask[]) => void
  onCancel: () => void
  saving: boolean
}

export function DraftReviewCard({ summary, tasks, onConfirm, onCancel, saving }: DraftReviewCardProps) {
  const { timezone } = useUserPreferences()
  const [drafts, setDrafts] = useState<EditableDraft[]>(() =>
      tasks.map((task) => ({
        content: task.content,
        project_name: task.project_name ?? null,
        tags: task.tags ?? [],
        priority: task.priority ?? null,
        due_at: task.due_at ?? null,
        reminder_times: task.reminder_times ?? [],
        repeat_rule: task.repeat_rule ?? null,
        selected: true,
        editing: false,
      }))
  )

  const selectedCount = useMemo(() => drafts.filter((draft) => draft.selected).length, [drafts])

  const updateDraft = (index: number, updates: Partial<EditableDraft>) => {
    setDrafts((current) => current.map((draft, i) => (i === index ? { ...draft, ...updates } : draft)))
  }

  const toggleAll = () => {
    const allSelected = drafts.every((draft) => draft.selected)
    setDrafts((current) => current.map((draft) => ({ ...draft, selected: !allSelected })))
  }

  const handleConfirm = () => {
    onConfirm(
      drafts
        .filter((draft) => draft.selected && draft.content.trim())
        .map((draft) => ({
          content: draft.content.trim(),
          project_name: draft.project_name,
          tags: draft.tags,
          priority: draft.priority,
          due_at: draft.due_at,
          reminder_times: draft.reminder_times,
          repeat_rule: draft.repeat_rule,
        }))
    )
  }

  return (
    <Card className="mt-4 w-full border-primary/15 bg-card/90 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <span className="rounded bg-primary/10 p-1 text-primary">
            <CheckCheck className="h-4 w-4" />
          </span>
          Review AI Drafts
        </CardTitle>
        <CardDescription>
          {summary || "Select the tasks you want to add. Click a task to edit it before saving."}
        </CardDescription>
      </CardHeader>

      <CardContent className="grid max-h-[50vh] gap-2 overflow-y-auto pt-0">
        {drafts.length === 0 ? (
          <div className="rounded-md border border-dashed py-8 text-center text-sm text-muted-foreground">
            No tasks were generated.
          </div>
        ) : (
          drafts.map((draft, index) => (
            <div
              key={`${draft.content}-${index}`}
              className={`group flex items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors ${draft.selected ? "border-border bg-card shadow-sm" : "border-transparent bg-muted/30 opacity-60"}`}
            >
              <button
                type="button"
                onClick={() => updateDraft(index, { selected: !draft.selected })}
                className={`mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded border transition-colors ${draft.selected ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background hover:border-primary/50"}`}
                aria-label={draft.selected ? "Deselect task" : "Select task"}
              >
                {draft.selected ? <Check className="h-3.5 w-3.5" /> : null}
              </button>

              <div className="min-w-0 flex-1">
                {draft.editing ? (
                  <Input
                    autoFocus
                    value={draft.content}
                    onBlur={() => updateDraft(index, { editing: false })}
                    onChange={(event) => updateDraft(index, { content: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        updateDraft(index, { editing: false })
                      }
                    }}
                    className="h-8"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => updateDraft(index, { editing: true })}
                    className="w-full truncate text-left text-sm font-medium leading-relaxed"
                  >
                    {draft.content}
                  </button>
                )}

                {(draft.project_name || draft.tags.length > 0 || draft.priority || draft.due_at || draft.reminder_times.length > 0 || draft.repeat_rule) && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {draft.project_name ? (
                      <span className="rounded-sm bg-blue-500/15 px-1.5 py-0.5 text-[11px] font-medium text-blue-600">
                        {draft.project_name}
                      </span>
                    ) : null}
                    {draft.priority ? (
                      <span className="rounded-sm bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-700">
                        P{draft.priority}
                      </span>
                    ) : null}
                    {draft.due_at ? (
                      <span className="rounded-sm bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                        {formatDateTimeInTimeZone(draft.due_at, timezone)}
                      </span>
                    ) : null}
                    {draft.reminder_times.map((reminder) => (
                      <span key={reminder} className="rounded-sm bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        Reminder · {formatDateTimeInTimeZone(reminder, timezone)}
                      </span>
                    ))}
                    {draft.repeat_rule ? (
                      <span className="rounded-sm bg-violet-500/15 px-1.5 py-0.5 text-[11px] font-medium text-violet-700">
                        {draft.repeat_rule}
                      </span>
                    ) : null}
                    {draft.tags.map((tag) => (
                      <span key={tag} className="rounded-sm bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                {!draft.editing ? (
                  <Button type="button" variant="ghost" size="icon" onClick={() => updateDraft(index, { editing: true })}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setDrafts((current) => current.filter((_, i) => i !== index))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))
        )}
      </CardContent>

      <CardFooter className="flex flex-col items-center justify-between gap-3 border-t bg-muted/20 sm:flex-row">
        <Button type="button" variant="ghost" onClick={toggleAll} className="w-full sm:w-auto">
          <CheckCheck className="h-4 w-4" />
          {drafts.every((draft) => draft.selected) ? "Deselect All" : "Select All"}
        </Button>

        <div className="flex w-full items-center gap-2 sm:w-auto">
          <Button type="button" variant="outline" onClick={onCancel} disabled={saving} className="flex-1 sm:flex-none">
            Cancel
          </Button>
          <Button type="button" onClick={handleConfirm} disabled={saving || selectedCount === 0} className="flex-1 sm:flex-none">
            Add {selectedCount} task{selectedCount === 1 ? "" : "s"}
          </Button>
        </div>
      </CardFooter>
    </Card>
  )
}
