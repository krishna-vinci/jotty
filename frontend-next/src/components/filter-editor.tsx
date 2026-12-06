"use client"

import { useState } from "react"

import { LabelBadge } from "@/components/label-badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import type { Label, Project, SavedFilterCriteria } from "@/lib/types"

interface FilterEditorProps {
  initialTitle: string
  initialCriteria: SavedFilterCriteria
  projects: Project[]
  labels: Label[]
  /** Show the title field (used when creating a filter). */
  withTitle: boolean
  saving: boolean
  error: string | null
  submitLabel: string
  onSubmit: (title: string, criteria: SavedFilterCriteria) => void
  onCancel: () => void
}

function toggleId(ids: number[], id: number) {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]
}

export function FilterEditor({
  initialTitle,
  initialCriteria,
  projects,
  labels,
  withTitle,
  saving,
  error,
  submitLabel,
  onSubmit,
  onCancel,
}: FilterEditorProps) {
  const [title, setTitle] = useState(initialTitle)
  const [criteria, setCriteria] = useState(initialCriteria)

  const update = (patch: Partial<SavedFilterCriteria>) => setCriteria((current) => ({ ...current, ...patch }))

  const invalidRange = !!criteria.due_from && !!criteria.due_to && criteria.due_from > criteria.due_to
  const canSubmit = !saving && !invalidRange && (!withTitle || title.trim() !== "")

  return (
    <Card>
      <CardContent className="p-4">
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (canSubmit) onSubmit(title.trim(), { ...criteria, search: criteria.search.trim() })
          }}
          className="space-y-5"
        >
          {withTitle ? (
            <div className="space-y-1.5">
              <label htmlFor="filter-title" className="text-sm font-medium">Title</label>
              <Input
                id="filter-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Filter title"
                maxLength={120}
                autoFocus
              />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label htmlFor="filter-search" className="text-sm font-medium">Search</label>
            <Input
              id="filter-search"
              value={criteria.search}
              onChange={(event) => update({ search: event.target.value })}
              placeholder="Text in the task title"
              maxLength={200}
            />
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={criteria.show_done}
              onCheckedChange={(checked) => update({ show_done: !!checked })}
              aria-label="Show done tasks"
            />
            Show done tasks
          </label>

          <div className="space-y-1.5">
            <p className="text-sm font-medium">Priority</p>
            <div className="flex flex-wrap gap-1">
              {[null, 1, 2, 3, 4, 5].map((value) => (
                <Button
                  key={value ?? "any"}
                  type="button"
                  size="sm"
                  variant={criteria.priority === value ? "default" : "outline"}
                  aria-pressed={criteria.priority === value}
                  onClick={() => update({ priority: value })}
                  className="h-7 px-2.5"
                >
                  {value ?? "Any"}
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium">Labels</p>
            {labels.length === 0 ? (
              <p className="text-xs text-muted-foreground">No labels yet.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {labels.map((label) => {
                  const active = criteria.label_ids.includes(label.id)
                  return (
                    <button
                      key={label.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => update({ label_ids: toggleId(criteria.label_ids, label.id) })}
                      className={cn(
                        "rounded-full outline-none ring-offset-2 ring-offset-background transition-opacity focus-visible:ring-2 focus-visible:ring-ring",
                        active ? "ring-2 ring-primary" : "opacity-60 hover:opacity-100"
                      )}
                    >
                      <LabelBadge label={label} />
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <p className="text-sm font-medium">Projects</p>
            {projects.length === 0 ? (
              <p className="text-xs text-muted-foreground">No projects yet.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {projects.map((project) => {
                  const active = criteria.project_ids.includes(project.id)
                  return (
                    <Button
                      key={project.id}
                      type="button"
                      size="sm"
                      variant={active ? "default" : "outline"}
                      aria-pressed={active}
                      onClick={() => update({ project_ids: toggleId(criteria.project_ids, project.id) })}
                      className="h-7 px-2.5"
                    >
                      {project.name}
                    </Button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="filter-due-from" className="text-sm font-medium">Due from</label>
              <Input
                id="filter-due-from"
                type="date"
                value={criteria.due_from ?? ""}
                onChange={(event) => update({ due_from: event.target.value || null })}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="filter-due-to" className="text-sm font-medium">Due until</label>
              <Input
                id="filter-due-to"
                type="date"
                value={criteria.due_to ?? ""}
                onChange={(event) => update({ due_to: event.target.value || null })}
              />
            </div>
          </div>
          {invalidRange ? <p className="text-sm text-destructive">The start date must be before the end date.</p> : null}

          {error ? <p role="alert" className="rounded-md border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p> : null}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {saving ? "Saving..." : submitLabel}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
