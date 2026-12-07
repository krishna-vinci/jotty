"use client"

import { useCallback, useId, useState, useSyncExternalStore, type ReactNode } from "react"
import { ChevronRight } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { COMPLETED_PAGE_SIZE } from "@/lib/completed-tasks"
import { cn } from "@/lib/utils"

const STORAGE_KEY = "jotty:completed-open"
const CHANGE_EVENT = "jotty:completed-open-changed"

// Fallback for browsers where storage throws, so the toggle still works for the session.
let memoryOpen = false

function readOpen(): boolean {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    if (value !== null) return value === "1"
  } catch {
    // storage unavailable
  }
  return memoryOpen
}

function subscribe(listener: () => void) {
  window.addEventListener(CHANGE_EVENT, listener)
  window.addEventListener("storage", listener)
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener)
    window.removeEventListener("storage", listener)
  }
}

export interface CompletedState {
  open: boolean
  toggle: () => void
  /** Number of completed rows to render, grown 20 at a time. */
  shown: number
  showMore: () => void
}

/** Open state is remembered per browser; the server snapshot is closed so hydration matches. */
export function useCompletedState(): CompletedState {
  const open = useSyncExternalStore(subscribe, readOpen, () => false)
  const [shown, setShown] = useState(COMPLETED_PAGE_SIZE)
  const toggle = useCallback(() => {
    memoryOpen = !readOpen()
    try {
      window.localStorage.setItem(STORAGE_KEY, memoryOpen ? "1" : "0")
    } catch {
      // storage unavailable
    }
    window.dispatchEvent(new Event(CHANGE_EVENT))
  }, [])
  const showMore = useCallback(() => setShown((count) => count + COMPLETED_PAGE_SIZE), [])
  return { open, toggle, shown, showMore }
}

export function CompletedSection({
  state,
  total,
  className,
  children,
}: {
  state: CompletedState
  total: number
  className?: string
  children: ReactNode
}) {
  const panelId = useId()
  if (total === 0) return null
  const remaining = total - state.shown
  return (
    <section aria-label="Completed tasks" className={cn("flex flex-col gap-0.5", className)}>
      <button
        type="button"
        aria-expanded={state.open}
        aria-controls={panelId}
        onClick={state.toggle}
        className="flex w-fit items-center gap-1.5 rounded-sm px-1 py-1 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight className={cn("h-4 w-4 transition-transform", state.open && "rotate-90")} />
        Completed ({total})
      </button>
      <div id={panelId} hidden={!state.open} className="flex flex-col gap-0.5">
        {state.open ? children : null}
        {state.open && remaining > 0 ? (
          <Button type="button" variant="ghost" size="sm" className="w-fit text-muted-foreground" onClick={state.showMore}>
            Show {Math.min(COMPLETED_PAGE_SIZE, remaining)} more
          </Button>
        ) : null}
      </div>
    </section>
  )
}

/** The single control that reveals completed tasks in Table and Gantt; count is after the other filters. */
export function ShowCompletedToggle({
  count,
  checked,
  onCheckedChange,
}: {
  count: number
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  if (count === 0 && !checked) return null
  return (
    <label className="flex items-center gap-2 text-sm">
      <Checkbox
        checked={checked}
        onCheckedChange={(value) => onCheckedChange(!!value)}
        aria-label={`Show completed (${count})`}
      />
      Show completed ({count})
    </label>
  )
}
