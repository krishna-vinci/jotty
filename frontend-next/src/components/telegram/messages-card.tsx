"use client"

import { useState } from "react"
import { Bell } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { errorMessage, normalizeTime, telegramRequest } from "@/lib/telegram"
import type { TelegramDigestResponse, TelegramSettings } from "@/lib/types"
import { InlineMessage } from "./confirm-dialog"

type Form = {
  notifications_enabled: boolean
  reminder_notifications: boolean
  daily_digest_enabled: boolean
  digest_time: string
  quiet_hours_start: string
  quiet_hours_end: string
}

function fromStatus(status: TelegramSettings): Form {
  return {
    notifications_enabled: status.notifications_enabled,
    reminder_notifications: status.reminder_notifications,
    daily_digest_enabled: status.daily_digest_enabled,
    digest_time: normalizeTime(status.digest_time) || "08:00",
    quiet_hours_start: normalizeTime(status.quiet_hours_start),
    quiet_hours_end: normalizeTime(status.quiet_hours_end),
  }
}

export function MessagesCard({ status, onStatus }: { status: TelegramSettings; onStatus: (next: TelegramSettings) => void }) {
  // Only the fields the user changed are kept here, so a background refetch can
  // refresh everything else without ever overwriting an unsaved edit.
  const [edits, setEdits] = useState<Partial<Form>>({})
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const server = fromStatus(status)
  const form: Form = { ...server, ...edits }
  const dirty = (Object.keys(edits) as (keyof Form)[]).some((key) => edits[key] !== server[key])
  const enabled = form.notifications_enabled

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setNotice("")
    setEdits((current) => ({ ...current, [key]: value }))
  }

  const save = async () => {
    const sent = edits
    setSaving(true)
    setError("")
    setNotice("")
    try {
      const next = await telegramRequest<TelegramSettings>("", {
        method: "PATCH",
        body: {
          notifications_enabled: form.notifications_enabled,
          reminder_notifications: form.reminder_notifications,
          daily_digest_enabled: form.daily_digest_enabled,
          digest_time: form.digest_time,
          quiet_hours_start: form.quiet_hours_start || null,
          quiet_hours_end: form.quiet_hours_end || null,
        },
      })
      // Keep anything changed while the request was running.
      setEdits((current) => Object.fromEntries(
        Object.entries(current).filter(([key, value]) => value !== sent[key as keyof Form]),
      ))
      onStatus(next)
      setNotice("Saved.")
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setSaving(false)
    }
  }

  const sendDigest = async () => {
    setSending(true)
    setError("")
    setNotice("")
    try {
      const result = await telegramRequest<TelegramDigestResponse>("/digest", { method: "POST" })
      setNotice(result.detail || "Digest sent.")
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setSending(false)
    }
  }

  const toggles: Array<{ key: "notifications_enabled" | "reminder_notifications" | "daily_digest_enabled"; label: string; hint: string }> = [
    { key: "notifications_enabled", label: "Telegram notifications", hint: "Turn this off to stop reminders and the digest. The bot still answers you." },
    { key: "reminder_notifications", label: "Reminders", hint: "Get a message when a task reminder is due." },
    { key: "daily_digest_enabled", label: "Daily digest", hint: "A daily summary of what is due." },
  ]

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><Bell className="h-5 w-5" /> Messages</CardTitle>
        <CardDescription>Choose what Jotty sends to your Telegram chat.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        <div className="space-y-3">
          {toggles.map(({ key, label, hint }) => (
            <div key={key} className="flex items-start gap-3">
              <Checkbox
                id={`telegram-${key}`}
                aria-labelledby={`telegram-${key}-label`}
                checked={form[key]}
                disabled={key !== "notifications_enabled" && !enabled}
                onCheckedChange={(checked) => set(key, Boolean(checked))}
              />
              <div className="min-w-0 space-y-0.5">
                <label id={`telegram-${key}-label`} htmlFor={`telegram-${key}`} className="block text-sm font-medium">{label}</label>
                <p className="text-xs text-muted-foreground">{hint}</p>
              </div>
            </div>
          ))}
        </div>

        {form.daily_digest_enabled && enabled ? (
          <div className="space-y-2">
            <label htmlFor="telegram-digest-time" className="text-sm font-medium">Digest time</label>
            <div className="flex flex-wrap items-center gap-3">
              <Input
                id="telegram-digest-time"
                type="time"
                className="w-32"
                value={form.digest_time}
                onChange={(event) => set("digest_time", event.target.value)}
              />
              <Button type="button" variant="outline" onClick={() => void sendDigest()} disabled={sending}>
                {sending ? "Sending..." : "Send digest now"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Time zone: {status.timezone}</p>
          </div>
        ) : null}

        <fieldset className="space-y-2" disabled={!enabled}>
          <legend className="text-sm font-medium">Quiet hours</legend>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label htmlFor="telegram-quiet-start" className="text-xs text-muted-foreground">From</label>
              <Input id="telegram-quiet-start" type="time" className="w-32" value={form.quiet_hours_start} onChange={(event) => set("quiet_hours_start", event.target.value)} />
            </div>
            <div className="space-y-1">
              <label htmlFor="telegram-quiet-end" className="text-xs text-muted-foreground">Until</label>
              <Input id="telegram-quiet-end" type="time" className="w-32" value={form.quiet_hours_end} onChange={(event) => set("quiet_hours_end", event.target.value)} />
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={!form.quiet_hours_start && !form.quiet_hours_end}
              onClick={() => { set("quiet_hours_start", ""); set("quiet_hours_end", "") }}
            >
              Clear
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Reminders that come due during quiet hours wait until they end.</p>
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => void save()} disabled={!dirty || saving}>{saving ? "Saving..." : "Save"}</Button>
          {notice ? <InlineMessage kind="success">{notice}</InlineMessage> : null}
        </div>
        {error ? <InlineMessage kind="error">{error}</InlineMessage> : null}
      </CardContent>
    </Card>
  )
}
