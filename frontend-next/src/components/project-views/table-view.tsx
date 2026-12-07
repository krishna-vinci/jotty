"use client"

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Columns3 } from "lucide-react"

import { ShowCompletedToggle } from "@/components/completed-section"
import { LabelBadge } from "@/components/label-badge"
import { BlockedBadge, SubtaskChip } from "@/components/task-badges"
import { useUserPreferences } from "@/components/user-preferences-provider"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { isCompleted } from "@/lib/completed-tasks"
import { formatDateInTimeZone } from "@/lib/timezone"
import { cn } from "@/lib/utils"
import type { Project, Task } from "@/lib/types"
import type { SelectionProps, ViewCommonProps } from "./types"
import { useReportVisible } from "./use-report-visible"

type ColumnId = "id" | "done" | "title" | "subtasks" | "priority" | "labels" | "due" | "start" | "end" | "created" | "updated"

const COLUMNS: { id: ColumnId; label: string; sortable: boolean }[] = [
  { id: "id", label: "#", sortable: true },
  { id: "done", label: "Done", sortable: true },
  { id: "title", label: "Title", sortable: true },
  { id: "subtasks", label: "Subtasks", sortable: true },
  { id: "priority", label: "Priority", sortable: true },
  { id: "labels", label: "Labels", sortable: false },
  { id: "due", label: "Due", sortable: true },
  { id: "start", label: "Start", sortable: true },
  { id: "end", label: "End", sortable: true },
  { id: "created", label: "Created", sortable: true },
  { id: "updated", label: "Updated", sortable: true },
]

const DEFAULT_COLUMNS: ColumnId[] = ["done", "title", "subtasks", "priority", "labels", "due"]
const PAGE_SIZE = 50

type SortState = { column: ColumnId; direction: "asc" | "desc" }

function columnsKey(projectId: number) {
  return `jotty:table-columns:${projectId}`
}

const COLUMNS_EVENT = "jotty:table-columns-changed"

function readRawColumns(projectId: number) {
  try {
    return window.localStorage.getItem(columnsKey(projectId))
  } catch {
    return null
  }
}

function parseColumns(raw: string | null): ColumnId[] {
  if (!raw) return DEFAULT_COLUMNS
  try {
    const parsed: unknown = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      const valid = parsed.filter((value): value is ColumnId => COLUMNS.some((column) => column.id === value))
      if (valid.length > 0) return valid
    }
  } catch {
    // malformed value
  }
  return DEFAULT_COLUMNS
}

function toTime(value: string | null | undefined) {
  if (!value) return null
  const time = new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`).getTime()
  return Number.isNaN(time) ? null : time
}

function sortValue(task: Task, column: ColumnId): number | string | null {
  switch (column) {
    case "id":
      return task.id
    case "done":
      return task.status === "completed" ? 1 : 0
    case "title":
      return task.content.toLowerCase()
    case "priority":
      return task.priority
    case "subtasks":
      return task.subtask_count ?? 0
    case "due":
      return toTime(task.due_date)
    case "start":
      return toTime(task.start_date)
    case "end":
      return toTime(task.end_date)
    case "created":
      return toTime(task.created_at)
    case "updated":
      return toTime(task.updated_at)
    default:
      return null
  }
}

function compareTasks(a: Task, b: Task, sort: SortState) {
  const left = sortValue(a, sort.column)
  const right = sortValue(b, sort.column)
  if (left === null && right === null) return 0
  if (left === null) return 1
  if (right === null) return -1
  const result = typeof left === "string" && typeof right === "string" ? left.localeCompare(right) : Number(left) - Number(right)
  return sort.direction === "asc" ? result : -result
}

export function TableView({
  project,
  tasks: allTasks,
  completed,
  isFiltered,
  onResetFilters,
  onTaskUpdate,
  onOpenTask,
  selection,
}: ViewCommonProps & { project: Project; selection?: SelectionProps }) {
  const { timezone } = useUserPreferences()
  const subscribe = useCallback((listener: () => void) => {
    window.addEventListener(COLUMNS_EVENT, listener)
    window.addEventListener("storage", listener)
    return () => {
      window.removeEventListener(COLUMNS_EVENT, listener)
      window.removeEventListener("storage", listener)
    }
  }, [])
  const rawColumns = useSyncExternalStore(
    subscribe,
    () => readRawColumns(project.id),
    () => null
  )
  const visible = useMemo(() => parseColumns(rawColumns), [rawColumns])
  const [sort, setSort] = useState<SortState>({ column: "id", direction: "desc" })
  const [page, setPage] = useState(0)

  const toggleColumn = (id: ColumnId, show: boolean) => {
    const next = show ? [...visible, id] : visible.filter((value) => value !== id)
    if (next.length === 0) return
    try {
      window.localStorage.setItem(columnsKey(project.id), JSON.stringify(next))
    } catch {
      // storage unavailable
    }
    window.dispatchEvent(new Event(COLUMNS_EVENT))
  }

  const completedCount = useMemo(() => allTasks.filter(isCompleted).length, [allTasks])
  const tasks = useMemo(
    () => (completed && !completed.show ? allTasks.filter((task) => !isCompleted(task)) : allTasks),
    [allTasks, completed]
  )
  const sorted = useMemo(() => [...tasks].sort((a, b) => compareTasks(a, b, sort)), [tasks, sort])
  useReportVisible(selection, sorted.map((task) => task.id))
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount - 1)
  const rows = sorted.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)
  const shownColumns = COLUMNS.filter((column) => visible.includes(column.id))
  const orderedIds = rows.map((task) => task.id)
  const selectedOnPage = selection ? orderedIds.filter((id) => selection.selectedIds.has(id)).length : 0
  const allOnPage = orderedIds.length > 0 && selectedOnPage === orderedIds.length
  const shiftRef = useRef(false)

  const toggleSort = (column: ColumnId) => {
    setSort((prev) => (prev.column === column ? { column, direction: prev.direction === "asc" ? "desc" : "asc" } : { column, direction: "asc" }))
    setPage(0)
  }

  const renderCell = (task: Task, column: ColumnId) => {
    switch (column) {
      case "id":
        return <span className="text-muted-foreground">{task.id}</span>
      case "done":
        return (
          <Checkbox
            checked={task.status === "completed"}
            onCheckedChange={(checked) => void onTaskUpdate(task.id, { status: checked ? "completed" : "pending" })}
            aria-label={`Mark "${task.content}" as done`}
          />
        )
      case "title":
        return (
          <span className="inline-flex items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenTask(task)}
            className={cn(
              "max-w-[28rem] truncate rounded-sm text-left font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
              task.status === "completed" && "text-muted-foreground line-through"
            )}
          >
            {task.content}
          </button>
          <BlockedBadge count={task.blocked_by_count ?? 0} />
          </span>
        )
      case "subtasks":
        return (task.subtask_count ?? 0) > 0 ? (
          <SubtaskChip done={task.subtask_done_count ?? 0} total={task.subtask_count ?? 0} />
        ) : (
          <span className="text-muted-foreground">-</span>
        )
      case "priority":
        return task.priority ? (
          <span className="rounded-md border px-1.5 py-0.5 text-xs font-medium">P{task.priority}</span>
        ) : (
          <span className="text-muted-foreground">-</span>
        )
      case "labels":
        return task.labels?.length ? (
          <div className="flex flex-wrap gap-1">
            {task.labels.map((label) => (
              <LabelBadge key={label.id} label={label} className="rounded-sm px-1.5 py-0.5 text-[11px]" />
            ))}
          </div>
        ) : (
          <span className="text-muted-foreground">-</span>
        )
      case "due":
        return formatDateInTimeZone(task.due_date, timezone) ?? <span className="text-muted-foreground">-</span>
      case "start":
        return formatDateInTimeZone(task.start_date, timezone) ?? <span className="text-muted-foreground">-</span>
      case "end":
        return formatDateInTimeZone(task.end_date, timezone) ?? <span className="text-muted-foreground">-</span>
      case "created":
        return formatDateInTimeZone(task.created_at, timezone) ?? <span className="text-muted-foreground">-</span>
      case "updated":
        return formatDateInTimeZone(task.updated_at, timezone) ?? <span className="text-muted-foreground">-</span>
    }
  }

  return (
    <div className="w-full min-w-0 space-y-3">
      <div className="flex items-center justify-between gap-2">
        {completed ? <ShowCompletedToggle count={completedCount} checked={completed.show} onCheckedChange={completed.onShowChange} /> : <span />}
        <Popover>
          <PopoverTrigger render={<Button type="button" variant="outline" size="sm" className="gap-2" />}>
            <Columns3 className="h-4 w-4" />
            Columns
          </PopoverTrigger>
          <PopoverContent align="end" className="w-48 gap-2 p-3">
            {COLUMNS.map((column) => (
              <label key={column.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={visible.includes(column.id)}
                  onCheckedChange={(checked) => toggleColumn(column.id, !!checked)}
                  aria-label={`Show ${column.label} column`}
                />
                {column.label}
              </label>
            ))}
          </PopoverContent>
        </Popover>
      </div>

      {tasks.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
          {completedCount > 0 && !completed?.show ? (
            <p>No open tasks. Show completed to see {completedCount}.</p>
          ) : isFiltered ? (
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
      ) : (
        <>
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {selection ? (
                    <TableHead className="w-8">
                      <Checkbox
                        checked={allOnPage}
                        indeterminate={selectedOnPage > 0 && !allOnPage}
                        onCheckedChange={(checked) => selection.onSelectMany(orderedIds, !!checked)}
                        aria-label="Select all visible tasks"
                      />
                    </TableHead>
                  ) : null}
                  {shownColumns.map((column) => {
                    const active = sort.column === column.id
                    const SortIcon = !active ? ArrowUpDown : sort.direction === "asc" ? ArrowUp : ArrowDown
                    return (
                      <TableHead
                        key={column.id}
                        aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
                      >
                        {column.sortable ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(column.id)}
                            className="inline-flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {column.label}
                            <SortIcon className={cn("h-3.5 w-3.5", !active && "opacity-40")} />
                          </button>
                        ) : (
                          column.label
                        )}
                      </TableHead>
                    )
                  })}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((task) => (
                  <TableRow
                    key={task.id}
                    data-state={selection?.selectedIds.has(task.id) ? "selected" : undefined}
                    className={cn(task.status === "completed" && "opacity-60")}
                  >
                    {selection ? (
                      <TableCell className="w-8">
                        <span
                          className="inline-flex"
                          role="presentation"
                          onClickCapture={(event) => {
                            shiftRef.current = event.shiftKey
                          }}
                        >
                          <Checkbox
                            checked={selection.selectedIds.has(task.id)}
                            onCheckedChange={() => selection.onSelect(task.id, { shift: shiftRef.current, orderedIds })}
                            aria-label="Select task"
                          />
                        </span>
                      </TableCell>
                    ) : null}
                    {shownColumns.map((column) => (
                      <TableCell key={column.id} className="whitespace-nowrap">
                        {renderCell(task, column.id)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {pageCount > 1 ? (
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>
                Page {currentPage + 1} of {pageCount}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Previous page"
                  disabled={currentPage === 0}
                  onClick={() => setPage(currentPage - 1)}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Next page"
                  disabled={currentPage >= pageCount - 1}
                  onClick={() => setPage(currentPage + 1)}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
