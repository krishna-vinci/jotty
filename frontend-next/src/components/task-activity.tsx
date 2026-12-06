"use client"

import { useCallback, useEffect, useState } from "react"

import { useUserPreferences } from "@/components/user-preferences-provider"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { fetchApiClient } from "@/lib/api-client"
import { formatRelativeTime, parseServerDate } from "@/lib/relative-time"
import { formatDateTimeInTimeZone } from "@/lib/timezone"
import type { Project, TaskEvent } from "@/lib/types"

const DATE_FIELDS: Record<string, string> = {
  due_date: "due date",
  start_date: "start date",
  end_date: "end date",
}

function describeChange(
  field: string,
  change: [unknown, unknown],
  ctx: { timezone: string; projectNames: Map<number, string> },
): string {
  const [oldValue, newValue] = Array.isArray(change) ? change : [null, null]

  if (field === "status") {
    if (newValue === "completed") return "marked done"
    if (newValue === "pending") return "reopened"
    return `changed status to ${String(newValue)}`
  }
  if (field === "content") {
    return `renamed to "${String(newValue ?? "")}"`
  }
  if (field in DATE_FIELDS) {
    const label = DATE_FIELDS[field]
    const formatted = typeof newValue === "string" ? formatDateTimeInTimeZone(newValue, ctx.timezone) : null
    return formatted ? `${label} set to ${formatted}` : `${label} cleared`
  }
  if (field === "priority") {
    const show = (value: unknown) => (value === null || value === undefined ? "none" : String(value))
    return `priority ${show(oldValue)} → ${show(newValue)}`
  }
  if (field === "project_id") {
    const name = (value: unknown) =>
      typeof value === "number" ? ctx.projectNames.get(value) ?? `project ${value}` : "Inbox"
    return `moved from ${name(oldValue)} to ${name(newValue)}`
  }
  if (field === "labels") {
    const before = Array.isArray(oldValue) ? (oldValue as unknown[]).map(String) : []
    const after = Array.isArray(newValue) ? (newValue as unknown[]).map(String) : []
    const added = after.filter((title) => !before.includes(title))
    const removed = before.filter((title) => !after.includes(title))
    const parts: string[] = []
    if (added.length) parts.push(`added label${added.length > 1 ? "s" : ""} ${added.join(", ")}`)
    if (removed.length) parts.push(`removed label${removed.length > 1 ? "s" : ""} ${removed.join(", ")}`)
    return parts.join("; ") || "changed labels"
  }
  if (field === "bucket_id") return "moved on board"
  if (field === "is_favorite") return newValue ? "favorited" : "unfavorited"
  return `changed ${field.replace(/_/g, " ")}`
}

const KIND_VERBS: Record<string, string> = {
  created: "created this task",
  deleted: "deleted this task",
  restored: "restored this task",
  moved: "moved this task",
  updated: "updated this task",
}

const RELATION_PHRASES: Record<string, { added: string; removed: string }> = {
  subtask: { added: "added subtask", removed: "removed subtask" },
  parent: { added: "set parent", removed: "removed parent" },
  blocks: { added: "linked as blocking", removed: "unlinked as blocking" },
  blocked_by: { added: "linked as blocked by", removed: "unlinked as blocked by" },
  related: { added: "linked as related to", removed: "unlinked as related to" },
}

function describeRelationEvent(event: TaskEvent): string | null {
  if (event.kind !== "relation_added" && event.kind !== "relation_removed") return null
  const changes = (event.changes ?? {}) as Record<string, unknown>
  const kind = typeof changes.kind === "string" ? changes.kind : ""
  const other = changes.other_task_id
  const phrases = RELATION_PHRASES[kind]
  const verb = phrases ? phrases[event.kind === "relation_added" ? "added" : "removed"] : event.kind === "relation_added" ? "added a relation to" : "removed a relation to"
  return typeof other === "number" ? `${verb} #${other}` : verb
}

export function TaskActivity({ taskId, refreshKey = 0 }: { taskId: number; refreshKey?: number }) {
  const { timezone } = useUserPreferences()
  const [events, setEvents] = useState<TaskEvent[] | null>(null)
  const [projectNames, setProjectNames] = useState<Map<number, string>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  const retry = useCallback(() => {
    setEvents(null)
    setReloadToken((value) => value + 1)
  }, [])

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        setError(null)
        const response = await fetchApiClient(`/v1/tasks/${taskId}/events?limit=100`)
        if (!response.ok) {
          throw new Error(await response.text())
        }
        const data = (await response.json()) as TaskEvent[]
        if (!cancelled) setEvents(data)
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error && loadError.message ? loadError.message : "Could not load activity")
        }
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [taskId, refreshKey, reloadToken])

  useEffect(() => {
    let cancelled = false

    const loadProjects = async () => {
      try {
        const response = await fetchApiClient("/v1/projects")
        if (!response.ok) return
        const projects = (await response.json()) as Project[]
        if (!cancelled) setProjectNames(new Map(projects.map((project) => [project.id, project.name])))
      } catch {
        // project names are optional; fall back to ids
      }
    }

    void loadProjects()
    return () => {
      cancelled = true
    }
  }, [])

  if (error) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-3 text-sm text-destructive">
        <p>{error}</p>
        <Button type="button" variant="outline" size="sm" onClick={retry}>
          Retry
        </Button>
      </div>
    )
  }

  if (events === null) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading activity">
        {[0, 1, 2].map((index) => (
          <div key={index} className="flex items-start gap-3">
            <Skeleton className="mt-1 h-2 w-2 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3.5 w-2/3" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
        ))}
      </div>
    )
  }

  if (events.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No activity yet</p>
  }

  return (
    <ol className="max-h-[45vh] space-y-4 overflow-y-auto pr-1">
      {events.map((event) => {
        const relationText = describeRelationEvent(event)
        const entries = relationText ? [] : Object.entries(event.changes ?? {})
        const absolute = formatDateTimeInTimeZone(parseServerDate(event.created_at).toISOString(), timezone)
        return (
          <li key={event.id} className="flex items-start gap-3 text-sm">
            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-foreground">
                <span className="font-medium">{event.actor?.username ?? "Someone"}</span>{" "}
                <span className="text-muted-foreground">{relationText ?? KIND_VERBS[event.kind] ?? event.kind}</span>
              </p>
              {entries.length > 0 && event.kind !== "created" ? (
                <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground marker:text-muted-foreground/50">
                  {entries.map(([field, change]) => (
                    <li key={field}>{describeChange(field, change as [unknown, unknown], { timezone, projectNames })}</li>
                  ))}
                </ul>
              ) : null}
              <Tooltip>
                <TooltipTrigger render={<span className="text-xs text-muted-foreground" />}>
                  {formatRelativeTime(event.created_at)}
                </TooltipTrigger>
                <TooltipContent>{absolute}</TooltipContent>
              </Tooltip>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
