"use client"

import { useEffect, useMemo, useRef, useState } from "react"

import { ShowCompletedToggle } from "@/components/completed-section"
import { useUserPreferences } from "@/components/user-preferences-provider"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { isCompleted } from "@/lib/completed-tasks"
import { getDateKeyInTimeZone, getTimeZoneParts, getTodayDateKey, zonedPartsToUtcDate } from "@/lib/timezone"
import { cn } from "@/lib/utils"
import { fetchRelations } from "@/lib/relations-api"
import type { Project, Task, TaskRelations } from "@/lib/types"
import type { TaskPatch, ViewCommonProps } from "./types"

const DAY_WIDTH = 36
const ROW_HEIGHT = 36
const MAX_RANGE_DAYS = 366
const DAY_MS = 86_400_000

type DragMode = "move" | "start" | "end"

interface Span {
  start: number
  end: number
}

interface DragState {
  id: number
  mode: DragMode
  base: Span
  delta: number
}

interface DragRef extends DragState {
  originX: number
  moved: boolean
}

function dayNumber(key: string) {
  const [year, month, day] = key.split("-").map(Number)
  return Math.round(Date.UTC(year, month - 1, day) / DAY_MS)
}

function dayKey(number: number) {
  return new Date(number * DAY_MS).toISOString().slice(0, 10)
}

function parseUtcLike(value: string) {
  return new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`)
}

function valueForDay(existing: string | null | undefined, number: number, timeZone: string) {
  const [year, month, day] = dayKey(number).split("-").map(Number)
  const time = existing ? getTimeZoneParts(parseUtcLike(existing), timeZone) : null
  return zonedPartsToUtcDate({ year, month, day, hour: time?.hour ?? 0, minute: time?.minute ?? 0 }, timeZone).toISOString()
}

function getSpan(task: Task, timeZone: string): Span | null {
  const startKey = getDateKeyInTimeZone(task.start_date, timeZone)
  const endKey = getDateKeyInTimeZone(task.end_date, timeZone)
  if (!startKey && !endKey) return null
  const start = dayNumber((startKey ?? endKey) as string)
  const end = endKey ? dayNumber(endKey) : start
  return { start, end: Math.max(start, end) }
}

function applyDrag(drag: DragState): Span {
  const { base, mode, delta } = drag
  if (mode === "move") return { start: base.start + delta, end: base.end + delta }
  if (mode === "start") return { start: Math.min(base.start + delta, base.end), end: base.end }
  return { start: base.start, end: Math.max(base.end + delta, base.start) }
}

const MAX_RELATION_FETCHES = 50
const RELATION_CONCURRENCY = 4
const ARROW_ELBOW = 8

interface RelationEntry {
  signature: string
  relations: TaskRelations
}

function relationSignature(task: Task) {
  return `${task.updated_at}:${task.blocked_by_count ?? 0}`
}

interface Edge {
  key: string
  path: string
  conflict: boolean
}

const MONTH_FORMAT = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", year: "numeric" })
const WEEKDAY_FORMAT = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "narrow" })

type Row =
  | { kind: "bar"; task: Task; span: Span }
  | { kind: "milestone"; task: Task; day: number }
  | { kind: "undated"; task: Task }

export function GanttView({
  project,
  tasks,
  completed,
  isFiltered,
  onResetFilters,
  onTaskUpdate,
  onOpenTask,
}: ViewCommonProps & { project: Project }) {
  const { timezone } = useUserPreferences()
  const todayKey = getTodayDateKey(timezone)
  const today = dayNumber(todayKey)

  const [rangeFrom, setRangeFrom] = useState(() => today - 7)
  const [rangeTo, setRangeTo] = useState(() => today + 30)
  const [showUndated, setShowUndated] = useState(false)
  const [drag, setDrag] = useState<DragState | null>(null)
  const dragRef = useRef<DragRef | null>(null)
  const suppressClick = useRef(false)

  const dayCount = rangeTo - rangeFrom + 1
  const trackWidth = dayCount * DAY_WIDTH

  const eligibleRows = useMemo<Row[]>(() => {
    const dated: Row[] = []
    const undated: Row[] = []
    for (const task of tasks) {
      const span = getSpan(task, timezone)
      if (span) {
        if (span.end >= rangeFrom && span.start <= rangeTo) dated.push({ kind: "bar", task, span })
        continue
      }
      const dueKey = getDateKeyInTimeZone(task.due_date, timezone)
      if (dueKey) {
        const day = dayNumber(dueKey)
        if (day >= rangeFrom && day <= rangeTo) dated.push({ kind: "milestone", task, day })
        continue
      }
      undated.push({ kind: "undated", task })
    }
    const anchor = (row: Row) => (row.kind === "bar" ? row.span.start : row.kind === "milestone" ? row.day : 0)
    dated.sort((a, b) => anchor(a) - anchor(b) || a.task.id - b.task.id)
    undated.sort((a, b) => a.task.id - b.task.id)
    return showUndated ? [...dated, ...undated] : dated
  }, [tasks, timezone, rangeFrom, rangeTo, showUndated])
  const completedCount = useMemo(() => eligibleRows.filter((row) => isCompleted(row.task)).length, [eligibleRows])
  const rows = useMemo(
    () => (completed && !completed.show ? eligibleRows.filter((row) => !isCompleted(row.task)) : eligibleRows),
    [eligibleRows, completed]
  )

  const [relationCache, setRelationCache] = useState<Map<number, RelationEntry>>(() => new Map())
  const relationCacheRef = useRef(relationCache)
  relationCacheRef.current = relationCache
  const inflightRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const targets = rows
      .filter((row) => row.kind !== "undated")
      .slice(0, MAX_RELATION_FETCHES)
      .map((row) => row.task)
      .filter((task) => {
        const signature = relationSignature(task)
        return relationCacheRef.current.get(task.id)?.signature !== signature && !inflightRef.current.has(`${task.id}:${signature}`)
      })
    if (targets.length === 0) return

    const queue = [...targets]
    const worker = async () => {
      for (let task = queue.shift(); task; task = queue.shift()) {
        const signature = relationSignature(task)
        const flightKey = `${task.id}:${signature}`
        inflightRef.current.add(flightKey)
        try {
          const relations = await fetchRelations(task.id)
          setRelationCache((prev) => new Map(prev).set(task.id, { signature, relations }))
        } catch {
          // arrows are optional; skip tasks whose relations cannot be loaded
        } finally {
          inflightRef.current.delete(flightKey)
        }
      }
    }
    for (let i = 0; i < Math.min(RELATION_CONCURRENCY, queue.length); i += 1) void worker()
  }, [rows])

  const edges = useMemo<Edge[]>(() => {
    const geometry = new Map<number, { left: number; right: number; midY: number; start: number; end: number }>()
    rows.forEach((row, index) => {
      if (row.kind === "undated") return
      const activeDrag = drag && drag.id === row.task.id ? drag : null
      const midY = index * ROW_HEIGHT + ROW_HEIGHT / 2
      if (row.kind === "bar") {
        const span = activeDrag ? applyDrag(activeDrag) : row.span
        const clippedStart = Math.max(span.start, rangeFrom)
        const clippedEnd = Math.min(span.end, rangeTo)
        if (clippedEnd < clippedStart) return
        const left = (clippedStart - rangeFrom) * DAY_WIDTH
        geometry.set(row.task.id, { left, right: left + (clippedEnd - clippedStart + 1) * DAY_WIDTH, midY, start: span.start, end: span.end })
      } else {
        const day = activeDrag ? applyDrag(activeDrag).start : row.day
        if (day < rangeFrom || day > rangeTo) return
        const center = (day - rangeFrom) * DAY_WIDTH + DAY_WIDTH / 2
        geometry.set(row.task.id, { left: center - 8, right: center + 8, midY, start: day, end: day })
      }
    })

    const pairs = new Map<string, [number, number]>()
    for (const [taskId, entry] of relationCache) {
      if (!geometry.has(taskId)) continue
      for (const blocker of entry.relations.blocked_by) pairs.set(`${blocker.id}>${taskId}`, [blocker.id, taskId])
      for (const blocked of entry.relations.blocks) pairs.set(`${taskId}>${blocked.id}`, [taskId, blocked.id])
    }

    const result: Edge[] = []
    for (const [key, [fromId, toId]] of pairs) {
      const from = geometry.get(fromId)
      const to = geometry.get(toId)
      if (!from || !to || from.midY === to.midY) continue
      const x1 = from.right
      const x2 = to.left
      const turnY = from.midY + (to.midY > from.midY ? 1 : -1) * (ROW_HEIGHT / 2)
      const path =
        x2 - x1 >= ARROW_ELBOW * 2
          ? `M ${x1} ${from.midY} H ${x1 + ARROW_ELBOW} V ${to.midY} H ${x2}`
          : `M ${x1} ${from.midY} H ${x1 + ARROW_ELBOW} V ${turnY} H ${x2 - ARROW_ELBOW} V ${to.midY} H ${x2}`
      result.push({ key, path, conflict: to.start < from.end })
    }
    return result
  }, [rows, relationCache, drag, rangeFrom, rangeTo])

  const months = useMemo(() => {
    const result: { key: string; label: string; offset: number; count: number }[] = []
    for (let i = 0; i < dayCount; i += 1) {
      const date = new Date((rangeFrom + i) * DAY_MS)
      const key = date.toISOString().slice(0, 7)
      const last = result[result.length - 1]
      if (last && last.key === key) last.count += 1
      else result.push({ key, label: MONTH_FORMAT.format(date), offset: i, count: 1 })
    }
    return result
  }, [rangeFrom, dayCount])

  const weekendBackground = useMemo(() => {
    const firstDow = new Date(rangeFrom * DAY_MS).getUTCDay()
    const shade = "color-mix(in srgb, var(--muted-foreground) 9%, transparent)"
    const stops = Array.from({ length: 7 }, (_, i) => {
      const dow = (firstDow + i) % 7
      const color = dow === 0 || dow === 6 ? shade : "transparent"
      return `${color} ${i * DAY_WIDTH}px ${(i + 1) * DAY_WIDTH}px`
    })
    return { backgroundImage: `linear-gradient(to right, ${stops.join(", ")})`, backgroundSize: `${DAY_WIDTH * 7}px 100%` }
  }, [rangeFrom])

  const handleRangeInput = (which: "from" | "to", value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return
    const number = dayNumber(value)
    const nextFrom = which === "from" ? number : rangeFrom
    const nextTo = which === "to" ? number : rangeTo
    if (nextTo < nextFrom || nextTo - nextFrom + 1 > MAX_RANGE_DAYS) return
    setRangeFrom(nextFrom)
    setRangeTo(nextTo)
  }

  const resetRange = () => {
    setRangeFrom(today - 7)
    setRangeTo(today + 30)
  }

  const commitSpan = (task: Task, span: Span) => {
    if (task.start_date == null && task.end_date == null) {
      void onTaskUpdate(task.id, { due_date: valueForDay(task.due_date, span.start, timezone) })
      return
    }
    const patch: TaskPatch = {
      start_date: valueForDay(task.start_date, span.start, timezone),
      end_date: valueForDay(task.end_date, span.end, timezone),
    }
    void onTaskUpdate(task.id, patch)
  }

  const beginDrag = (event: React.PointerEvent<HTMLElement>, task: Task, base: Span, mode: DragMode) => {
    if (event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { id: task.id, mode, base, delta: 0, originX: event.clientX, moved: false }
    setDrag({ id: task.id, mode, base, delta: 0 })
  }

  const moveDrag = (event: React.PointerEvent<HTMLElement>) => {
    const current = dragRef.current
    if (!current) return
    const dx = event.clientX - current.originX
    if (Math.abs(dx) > 3) current.moved = true
    const delta = Math.round(dx / DAY_WIDTH)
    if (delta !== current.delta) {
      current.delta = delta
      setDrag({ id: current.id, mode: current.mode, base: current.base, delta })
    }
  }

  const endDrag = (task: Task, cancelled: boolean) => {
    const current = dragRef.current
    dragRef.current = null
    setDrag(null)
    if (!current) return
    if (current.moved) {
      suppressClick.current = true
      window.setTimeout(() => {
        suppressClick.current = false
      }, 0)
    }
    if (!cancelled && current.delta !== 0) {
      commitSpan(task, applyDrag(current))
    }
  }

  const handleUndatedClick = (event: React.MouseEvent<HTMLDivElement>, task: Task) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const index = Math.floor((event.clientX - rect.left) / DAY_WIDTH)
    if (index < 0 || index >= dayCount) return
    const day = rangeFrom + index
    void onTaskUpdate(task.id, {
      start_date: valueForDay(null, day, timezone),
      end_date: valueForDay(null, day, timezone),
    })
  }

  const emptyMessage = () => {
    if (tasks.length === 0) {
      return isFiltered ? (
        <>
          <p>No tasks match these filters</p>
          <Button type="button" variant="outline" size="sm" onClick={onResetFilters}>
            Reset
          </Button>
        </>
      ) : (
        <p>No tasks yet in {project.name}!</p>
      )
    }
    if (completedCount > 0 && !completed?.show) return <p>No open tasks here. Show completed to see {completedCount}.</p>
    return <p>No dated tasks in this range. Change the range or show tasks without dates.</p>
  }

  const titleColumn = "sticky left-0 z-20 flex w-[var(--title-w)] shrink-0 items-center border-r bg-background px-2"

  return (
    <div className="w-full min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <label htmlFor="gantt-from" className="text-xs text-muted-foreground">
            From
          </label>
          <Input
            id="gantt-from"
            type="date"
            value={dayKey(rangeFrom)}
            onChange={(event) => handleRangeInput("from", event.target.value)}
            className="h-8 w-36"
          />
          <label htmlFor="gantt-to" className="text-xs text-muted-foreground">
            To
          </label>
          <Input
            id="gantt-to"
            type="date"
            value={dayKey(rangeTo)}
            onChange={(event) => handleRangeInput("to", event.target.value)}
            className="h-8 w-36"
          />
          <Button type="button" variant="outline" size="sm" onClick={resetRange}>
            Today
          </Button>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={showUndated} onCheckedChange={(checked) => setShowUndated(!!checked)} aria-label="Show tasks without dates" />
          Show tasks without dates
        </label>
        {completed ? <ShowCompletedToggle count={completedCount} checked={completed.show} onCheckedChange={completed.onShowChange} /> : null}
      </div>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
          {emptyMessage()}
        </div>
      ) : (
        <div className="max-h-[70vh] overflow-auto rounded-lg border [--title-w:140px] sm:[--title-w:220px]">
          <div style={{ width: `calc(var(--title-w) + ${trackWidth}px)` }}>
            <div className="sticky top-0 z-30 bg-background">
              <div className="flex border-b" style={{ height: 24 }}>
                <div className={cn(titleColumn, "z-40 text-xs font-medium text-muted-foreground")}>Task</div>
                <div className="relative" style={{ width: trackWidth }}>
                  {months.map((month) => (
                    <div
                      key={month.key}
                      className="absolute top-0 flex h-full items-center overflow-hidden border-l px-1.5 text-xs font-medium"
                      style={{ left: month.offset * DAY_WIDTH, width: month.count * DAY_WIDTH }}
                    >
                      <span className="truncate">{month.label}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex border-b">
                <div className={cn(titleColumn, "z-40")} />
                <div className="flex" style={{ width: trackWidth }}>
                  {Array.from({ length: dayCount }, (_, i) => {
                    const number = rangeFrom + i
                    const date = new Date(number * DAY_MS)
                    const isToday = number === today
                    return (
                      <div
                        key={number}
                        className="flex shrink-0 flex-col items-center justify-center py-0.5 text-[10px] leading-tight text-muted-foreground"
                        style={{ width: DAY_WIDTH }}
                      >
                        <span>{WEEKDAY_FORMAT.format(date)}</span>
                        <span
                          className={cn(
                            "flex h-5 w-5 items-center justify-center rounded-full text-[11px]",
                            isToday && "bg-primary font-semibold text-primary-foreground"
                          )}
                        >
                          {date.getUTCDate()}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>

            <div className="relative">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 top-0 z-0"
                style={{ left: "var(--title-w)", width: trackWidth, ...weekendBackground }}
              />
              {today >= rangeFrom && today <= rangeTo ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 top-0 z-[5] w-px bg-primary"
                  style={{ left: `calc(var(--title-w) + ${(today - rangeFrom) * DAY_WIDTH + DAY_WIDTH / 2}px)` }}
                />
              ) : null}

              {rows.map((row) => {
                const task = row.task
                const done = task.status === "completed"
                const activeDrag = drag && drag.id === task.id ? drag : null
                return (
                  <div key={task.id} className="relative flex border-b last:border-b-0" style={{ height: ROW_HEIGHT }}>
                    <div className={titleColumn}>
                      <button
                        type="button"
                        onClick={() => onOpenTask(task)}
                        className={cn(
                          "w-full truncate rounded-sm text-left text-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
                          done && "text-muted-foreground line-through"
                        )}
                      >
                        {task.content}
                      </button>
                    </div>

                    <div
                      className={cn("relative z-10", row.kind === "undated" && "cursor-pointer")}
                      style={{ width: trackWidth, height: ROW_HEIGHT }}
                      title={row.kind === "undated" ? "Click a day to schedule this task" : undefined}
                      onClick={row.kind === "undated" ? (event) => handleUndatedClick(event, task) : undefined}
                    >
                      {row.kind === "bar"
                        ? (() => {
                            const span = activeDrag ? applyDrag(activeDrag) : row.span
                            const clippedStart = Math.max(span.start, rangeFrom)
                            const clippedEnd = Math.min(span.end, rangeTo)
                            if (clippedEnd < clippedStart) return null
                            const left = (clippedStart - rangeFrom) * DAY_WIDTH
                            const width = (clippedEnd - clippedStart + 1) * DAY_WIDTH
                            return (
                              <div
                                role="button"
                                tabIndex={0}
                                aria-label={`${task.content}, ${dayKey(span.start)} to ${dayKey(span.end)}`}
                                onPointerDown={(event) => beginDrag(event, task, row.span, "move")}
                                onPointerMove={moveDrag}
                                onPointerUp={() => endDrag(task, false)}
                                onPointerCancel={() => endDrag(task, true)}
                                onClick={() => {
                                  if (suppressClick.current) return
                                  onOpenTask(task)
                                }}
                                onKeyDown={(event) => {
                                  if (event.key === "Enter" || event.key === " ") {
                                    event.preventDefault()
                                    onOpenTask(task)
                                  }
                                }}
                                className={cn(
                                  "absolute top-1.5 flex h-6 cursor-grab select-none items-center rounded-md bg-primary text-xs text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 active:cursor-grabbing",
                                  done && "opacity-50"
                                )}
                                style={{ left, width, touchAction: "none" }}
                              >
                                {span.start >= rangeFrom ? (
                                  <span
                                    aria-hidden="true"
                                    className="absolute inset-y-0 left-0 w-2 cursor-ew-resize rounded-l-md hover:bg-primary-foreground/30"
                                    style={{ touchAction: "none" }}
                                    onPointerDown={(event) => beginDrag(event, task, row.span, "start")}
                                  />
                                ) : null}
                                <span className="pointer-events-none truncate px-2.5">{task.content}</span>
                                {span.end <= rangeTo ? (
                                  <span
                                    aria-hidden="true"
                                    className="absolute inset-y-0 right-0 w-2 cursor-ew-resize rounded-r-md hover:bg-primary-foreground/30"
                                    style={{ touchAction: "none" }}
                                    onPointerDown={(event) => beginDrag(event, task, row.span, "end")}
                                  />
                                ) : null}
                              </div>
                            )
                          })()
                        : null}

                      {row.kind === "milestone"
                        ? (() => {
                            const day = activeDrag ? applyDrag(activeDrag).start : row.day
                            if (day < rangeFrom || day > rangeTo) return null
                            return (
                              <div
                                role="button"
                                tabIndex={0}
                                aria-label={`${task.content}, due ${dayKey(day)}`}
                                onPointerDown={(event) => beginDrag(event, task, { start: row.day, end: row.day }, "move")}
                                onPointerMove={moveDrag}
                                onPointerUp={() => endDrag(task, false)}
                                onPointerCancel={() => endDrag(task, true)}
                                onClick={() => {
                                  if (suppressClick.current) return
                                  onOpenTask(task)
                                }}
                                onKeyDown={(event) => {
                                  if (event.key === "Enter" || event.key === " ") {
                                    event.preventDefault()
                                    onOpenTask(task)
                                  }
                                }}
                                className={cn(
                                  "absolute top-2.5 h-4 w-4 rotate-45 cursor-grab select-none rounded-[3px] bg-primary outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 active:cursor-grabbing",
                                  done && "opacity-50"
                                )}
                                style={{ left: (day - rangeFrom) * DAY_WIDTH + DAY_WIDTH / 2 - 8, touchAction: "none" }}
                              />
                            )
                          })()
                        : null}
                    </div>
                  </div>
                )
              })}

              {edges.length > 0 ? (
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 z-[15] overflow-visible"
                  style={{ left: "var(--title-w)", width: trackWidth, height: rows.length * ROW_HEIGHT, pointerEvents: "none" }}
                >
                  <defs>
                    <marker id="gantt-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                      <path d="M 0 0 L 8 4 L 0 8 z" fill="var(--muted-foreground)" />
                    </marker>
                    <marker id="gantt-arrow-conflict" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                      <path d="M 0 0 L 8 4 L 0 8 z" fill="var(--destructive)" />
                    </marker>
                  </defs>
                  {edges.map((edge) => (
                    <path
                      key={edge.key}
                      d={edge.path}
                      fill="none"
                      strokeWidth={1.5}
                      stroke={edge.conflict ? "var(--destructive)" : "var(--muted-foreground)"}
                      markerEnd={edge.conflict ? "url(#gantt-arrow-conflict)" : "url(#gantt-arrow)"}
                    />
                  ))}
                </svg>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
