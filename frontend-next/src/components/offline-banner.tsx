"use client"

import { useEffect, useState, useSyncExternalStore } from "react"

import { QUEUE_CHANGED_EVENT, getQueueCount, startOfflineQueue } from "@/lib/offline-queue"

function changeLabel(count: number) {
  return count === 1 ? "1 change" : `${count} changes`
}

function subscribeOnline(callback: () => void) {
  window.addEventListener("online", callback)
  window.addEventListener("offline", callback)
  return () => {
    window.removeEventListener("online", callback)
    window.removeEventListener("offline", callback)
  }
}

export function OfflineBanner() {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine !== false, () => true)
  const [count, setCount] = useState(0)

  useEffect(() => {
    const onQueue = (event: Event) => setCount((event as CustomEvent<{ count: number }>).detail.count)
    window.addEventListener(QUEUE_CHANGED_EVENT, onQueue)
    const stop = startOfflineQueue()
    void getQueueCount().then(setCount)
    return () => {
      window.removeEventListener(QUEUE_CHANGED_EVENT, onQueue)
      stop()
    }
  }, [])

  let message: string | null = null
  if (!online) {
    message = count > 0 ? `Offline. ${changeLabel(count)} will sync when you reconnect.` : "Offline. Changes will sync when you reconnect."
  } else if (count > 0) {
    message = `Syncing ${changeLabel(count)}...`
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] z-50 max-w-[calc(100vw-2rem)]"
    >
      {message && (
        <div className="rounded-full border bg-background px-4 py-2 text-sm text-foreground shadow-md">
          {message}
        </div>
      )}
    </div>
  )
}
