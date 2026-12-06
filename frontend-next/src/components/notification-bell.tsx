"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Bell } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { fetchApiClient } from "@/lib/api-client"
import { formatRelativeTime } from "@/lib/relative-time"
import { cn } from "@/lib/utils"
import type { NotificationFeed, NotificationItem } from "@/lib/types"

const POLL_INTERVAL_MS = 60_000
const SEEN_DELAY_MS = 1_500

export function humanizeKind(kind: string) {
  if (kind === "reminder") return "Reminder"
  return kind
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")
}

export function NotificationBell() {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<NotificationItem[] | null>(null)
  const [unreadCount, setUnreadCount] = useState(0)
  const [error, setError] = useState(false)
  const unreadRef = useRef(0)
  unreadRef.current = unreadCount

  const refresh = useCallback(async () => {
    try {
      const response = await fetchApiClient("/v1/notifications?limit=30")
      if (!response.ok) throw new Error("Failed to load notifications")
      const feed = (await response.json()) as NotificationFeed
      setItems(feed.items)
      setUnreadCount(feed.unread_count)
      setError(false)
    } catch {
      setError(true)
    }
  }, [])

  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void refresh()
    }
    refreshIfVisible()
    const interval = window.setInterval(refreshIfVisible, POLL_INTERVAL_MS)
    window.addEventListener("focus", refreshIfVisible)
    document.addEventListener("visibilitychange", refreshIfVisible)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener("focus", refreshIfVisible)
      document.removeEventListener("visibilitychange", refreshIfVisible)
    }
  }, [refresh])

  useEffect(() => {
    if (!open) return
    void refresh()
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetchApiClient("/v1/notifications/seen", { method: "POST" })
        if (response.ok) setUnreadCount(0)
      } catch {
        // the badge stays until the next successful refresh
      }
    }, SEEN_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [open, refresh])

  const badge = unreadCount > 9 ? "9+" : String(unreadCount)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
            className="relative rounded-full text-muted-foreground hover:text-foreground"
          />
        }
      >
        <Bell className="h-5 w-5" />
        {unreadCount > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-white"
          >
            {badge}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(22rem,calc(100vw-2rem))] gap-0 p-0">
        <div className="border-b px-3 py-2.5 text-sm font-medium">Notifications</div>
        <div className="max-h-[min(24rem,70vh)] overflow-y-auto">
          {error && items === null ? (
            <p role="alert" className="px-4 py-8 text-center text-sm text-destructive">
              Could not load notifications.
            </p>
          ) : items === null ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">Loading...</p>
          ) : items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">You&apos;re all caught up</p>
          ) : (
            <ul className="py-1">
              {items.map((item) => (
                <li key={item.id}>
                  <Link
                    href={`/tasks/${item.task_id}`}
                    onClick={() => setOpen(false)}
                    className="flex items-start gap-2.5 px-3 py-2.5 outline-none hover:bg-accent focus-visible:bg-accent"
                  >
                    <span
                      aria-label={item.unread ? "Unread" : undefined}
                      className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", item.unread ? "bg-primary" : "bg-transparent")}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-medium text-muted-foreground">{humanizeKind(item.kind)}</span>
                      <span className="block truncate text-sm">{item.task_title}</span>
                      <span className="block text-xs text-muted-foreground">{formatRelativeTime(item.created_at)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {error && items !== null ? (
            <p role="alert" className="border-t px-4 py-2 text-xs text-destructive">
              Could not refresh. Showing the last loaded list.
            </p>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}
