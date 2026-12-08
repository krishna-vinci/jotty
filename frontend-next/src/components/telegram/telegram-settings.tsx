"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { errorMessage, loadTelegramStatus } from "@/lib/telegram"
import type { TelegramSettings } from "@/lib/types"
import { BotCard } from "./bot-card"
import { ChatCard } from "./chat-card"
import { MessagesCard } from "./messages-card"

const POLL_MS = 3000

export function TelegramSettingsPanel() {
  const [status, setStatus] = useState<TelegramSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const next = await loadTelegramStatus()
      if (mounted.current) setStatus(next)
    } catch (reason) {
      if (mounted.current) setError(errorMessage(reason))
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // Background refetch: failures are ignored, results only replace server state.
  const refresh = useCallback(async () => {
    try {
      const next = await loadTelegramStatus()
      if (mounted.current) setStatus(next)
      return next
    } catch {
      return null
    }
  }, [])

  const connecting = status?.bot_state === "connecting"
  useEffect(() => {
    if (!connecting) return
    const timer = setInterval(() => { void refresh() }, POLL_MS)
    return () => clearInterval(timer)
  }, [connecting, refresh])

  if (loading && !status) {
    return (
      <div className="space-y-4" role="status" aria-label="Loading Telegram settings">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }

  if (!status) {
    return (
      <div className="space-y-3 rounded-lg border border-border/70 p-4 text-sm">
        <p role="alert" className="text-destructive">{error || "Could not load Telegram settings."}</p>
        <Button variant="outline" onClick={() => void load()}>Retry</Button>
      </div>
    )
  }

  return (
    <section aria-label="Telegram" className="space-y-4">
      <h2 className="text-lg font-semibold">Telegram</h2>
      <BotCard status={status} onStatus={setStatus} />
      <ChatCard status={status} onStatus={setStatus} refresh={refresh} />
      {status.linked ? <MessagesCard status={status} onStatus={setStatus} /> : null}
    </section>
  )
}
