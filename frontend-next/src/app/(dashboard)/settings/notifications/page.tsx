"use client"

import { useEffect, useMemo, useState } from "react"
import { Bell, Bot, ExternalLink, Link2, RefreshCw, Send, ShieldCheck, Unplug } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { fetchApiClient } from "@/lib/api-client"
import type { TelegramLinkTokenResponse, TelegramSettings } from "@/lib/types"
import { WebPushSettings } from "@/components/web-push-settings"

type PreferencesForm = {
  notifications_enabled: boolean
  reminder_notifications: boolean
  subscription_notifications: boolean
  daily_digest_enabled: boolean
  quiet_hours_start: string
  quiet_hours_end: string
}

type BooleanPreferenceKey =
  | "notifications_enabled"
  | "reminder_notifications"
  | "subscription_notifications"
  | "daily_digest_enabled"

function emptyPreferences(): PreferencesForm {
  return {
    notifications_enabled: true,
    reminder_notifications: true,
    subscription_notifications: true,
    daily_digest_enabled: false,
    quiet_hours_start: "",
    quiet_hours_end: "",
  }
}

export default function NotificationsSettingsPage() {
  const [settings, setSettings] = useState<TelegramSettings | null>(null)
  const [preferences, setPreferences] = useState<PreferencesForm>(emptyPreferences)
  const [linkToken, setLinkToken] = useState<TelegramLinkTokenResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [generatingLink, setGeneratingLink] = useState(false)
  const [registeringWebhook, setRegisteringWebhook] = useState(false)
  const [unlinking, setUnlinking] = useState(false)

  const linkExpiresLabel = useMemo(() => {
    if (!linkToken?.expires_at) {
      return null
    }
    return new Date(linkToken.expires_at).toLocaleString()
  }, [linkToken])

  useEffect(() => {
    const loadSettings = async () => {
      setLoading(true)
      try {
        const response = await fetchApiClient("/v1/notifications/telegram")
        if (!response.ok) {
          throw new Error(await response.text())
        }
        const payload = (await response.json()) as TelegramSettings
        setSettings(payload)
        setPreferences({
          notifications_enabled: payload.notifications_enabled,
          reminder_notifications: payload.reminder_notifications,
          subscription_notifications: payload.subscription_notifications,
          daily_digest_enabled: payload.daily_digest_enabled,
          quiet_hours_start: payload.quiet_hours_start ?? "",
          quiet_hours_end: payload.quiet_hours_end ?? "",
        })
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to load notification settings")
      } finally {
        setLoading(false)
      }
    }

    void loadSettings()
  }, [])

  const refreshSettings = async () => {
    const response = await fetchApiClient("/v1/notifications/telegram")
    if (!response.ok) {
      throw new Error(await response.text())
    }
    const payload = (await response.json()) as TelegramSettings
    setSettings(payload)
    setPreferences({
      notifications_enabled: payload.notifications_enabled,
      reminder_notifications: payload.reminder_notifications,
      subscription_notifications: payload.subscription_notifications,
      daily_digest_enabled: payload.daily_digest_enabled,
      quiet_hours_start: payload.quiet_hours_start ?? "",
      quiet_hours_end: payload.quiet_hours_end ?? "",
    })
  }

  const savePreferences = async () => {
    setSaving(true)
    try {
      const response = await fetchApiClient("/v1/notifications/telegram", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(preferences),
      })
      if (!response.ok) {
        throw new Error(await response.text())
      }
      const payload = (await response.json()) as TelegramSettings
      setSettings(payload)
      toast.success("Telegram preferences updated")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to update preferences")
    } finally {
      setSaving(false)
    }
  }

  const generateLinkCode = async () => {
    setGeneratingLink(true)
    try {
      const response = await fetchApiClient("/v1/notifications/telegram/link-token", {
        method: "POST",
      })
      if (!response.ok) {
        throw new Error(await response.text())
      }
      const payload = (await response.json()) as TelegramLinkTokenResponse
      setLinkToken(payload)
      toast.success("Fresh Telegram link code generated")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to generate link code")
    } finally {
      setGeneratingLink(false)
    }
  }

  const copyLinkCode = async () => {
    if (!linkToken?.link_code) {
      return
    }
    await navigator.clipboard.writeText(linkToken.link_code)
    toast.success("Link code copied")
  }

  const sendTestMessage = async () => {
    setTesting(true)
    try {
      const response = await fetchApiClient("/v1/notifications/telegram/test", {
        method: "POST",
      })
      if (!response.ok) {
        throw new Error(await response.text())
      }
      toast.success("Telegram test message sent")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to send test message")
    } finally {
      setTesting(false)
    }
  }

  const registerWebhook = async () => {
    setRegisteringWebhook(true)
    try {
      const response = await fetchApiClient("/v1/notifications/telegram/webhook/register", {
        method: "POST",
      })
      if (!response.ok) {
        throw new Error(await response.text())
      }
      await refreshSettings()
      toast.success("Telegram webhook registered")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to register webhook")
    } finally {
      setRegisteringWebhook(false)
    }
  }

  const unlinkTelegram = async () => {
    setUnlinking(true)
    try {
      const response = await fetchApiClient("/v1/notifications/telegram/link", {
        method: "DELETE",
      })
      if (!response.ok) {
        throw new Error(await response.text())
      }
      const payload = (await response.json()) as TelegramSettings
      setSettings(payload)
      setLinkToken(null)
      toast.success("Telegram disconnected")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to disconnect Telegram")
    } finally {
      setUnlinking(false)
    }
  }

  const setPreference = <K extends keyof PreferencesForm>(key: K, value: PreferencesForm[K]) => {
    setPreferences((current) => ({ ...current, [key]: value }))
  }

  const setBooleanPreference = (key: BooleanPreferenceKey, value: boolean) => {
    setPreferences((current) => ({ ...current, [key]: value }))
  }

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">Notifications</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Enable browser reminders on each device, or connect Telegram as an optional notification channel.
        </p>
      </div>

      <WebPushSettings />

      {loading ? <p role="status" className="text-sm text-muted-foreground">Loading Telegram settings...</p> : null}

      {!loading ? <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Bot className="h-5 w-5" /> Telegram instance status
          </CardTitle>
          <CardDescription>
            This deployment uses one bot per self-hosted instance, with user-specific linking and delivery preferences.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-border/70 p-4">
              <div className="font-medium">Bot configuration</div>
              <p className="mt-1 text-muted-foreground">
                {settings?.configured ? "Telegram bot token is configured." : "Telegram bot token is not configured on this instance yet."}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Mode: <span className="font-medium text-foreground">{settings?.mode ?? "unknown"}</span>
                {settings?.bot_username ? ` - Bot: @${settings.bot_username.replace(/^@/, "")}` : ""}
              </p>
            </div>
            <div className="rounded-lg border border-border/70 p-4">
              <div className="font-medium">Your link status</div>
              <p className="mt-1 text-muted-foreground">
                {settings?.linked ? "Your Telegram account is linked to this Jotty account." : "Your Telegram account is not linked yet."}
              </p>
              {settings?.linked ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  Chat: {settings.telegram_chat_id}
                  {settings.telegram_username ? ` - Username: @${settings.telegram_username}` : ""}
                </p>
              ) : null}
            </div>
          </div>

          {settings?.can_manage_instance && settings?.mode === "webhook" ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border/70 p-4">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">Admin webhook tools</div>
                <p className="text-xs text-muted-foreground">
                  Register the webhook after setting `WEBHOOK_PUBLIC_URL` (or `PUBLIC_URL`) and `TELEGRAM_WEBHOOK_SECRET`.
                </p>
                {settings.webhook_url ? <p className="mt-1 break-all text-xs text-muted-foreground">{settings.webhook_url}</p> : null}
              </div>
              <Button variant="outline" onClick={() => void registerWebhook()} disabled={registeringWebhook || !settings.configured}>
                {registeringWebhook ? "Registering..." : "Register webhook"}
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Link2 className="h-5 w-5" /> Link Telegram
          </CardTitle>
          <CardDescription>
            Generate a short-lived link code, then open the bot and send `/start` with that code.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => void generateLinkCode()} disabled={generatingLink || !settings?.configured}>
              {generatingLink ? "Generating..." : "Generate link code"}
            </Button>
            <Button variant="outline" onClick={() => void sendTestMessage()} disabled={testing || !settings?.linked}>
              <Send className="mr-2 h-4 w-4" />
              {testing ? "Sending..." : "Send test message"}
            </Button>
            <Button variant="outline" onClick={() => void unlinkTelegram()} disabled={unlinking || !settings?.linked}>
              <Unplug className="mr-2 h-4 w-4" />
              {unlinking ? "Disconnecting..." : "Disconnect Telegram"}
            </Button>
          </div>

          {linkToken ? (
            <div className="rounded-xl border border-border/70 bg-muted/20 p-4">
              <div className="grid gap-4 md:grid-cols-[1fr_auto] md:items-end">
                <div className="space-y-2">
                  <label htmlFor="telegram-link-code" className="text-sm font-medium">Link code</label>
                  <Input id="telegram-link-code" readOnly value={linkToken.link_code} />
                  <p className="text-xs text-muted-foreground">
                    Expires: {linkExpiresLabel ?? "soon"}
                  </p>
                </div>
                <Button variant="outline" onClick={() => void copyLinkCode()}>Copy code</Button>
              </div>

              <div className="mt-4 space-y-2 text-sm text-muted-foreground">
                {linkToken.link_url ? (
                  <p>
                    Open the bot directly: <a className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline" href={linkToken.link_url} target="_blank" rel="noreferrer">Launch Telegram <ExternalLink className="h-3.5 w-3.5" /></a>
                  </p>
                ) : (
                  <p>Open your Telegram bot manually, then send <code>/start {linkToken.link_code}</code>.</p>
                )}
                <p>If webhook mode is used, linking works once this instance has a reachable public URL and registered webhook.</p>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Bell className="h-5 w-5" /> Delivery preferences
          </CardTitle>
          <CardDescription>
            Stored per user. Reminder delivery is active now; subscription and digest preferences are ready for the next Telegram features.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4">
            {([
              ["notifications_enabled", "Enable Telegram notifications", "Master switch for all Telegram deliveries on your account."],
              ["reminder_notifications", "Reminder alerts", "Send task reminders to Telegram when they become due."],
              ["subscription_notifications", "Subscribed task updates", "Prepare for task-change alerts from task subscriptions."],
              ["daily_digest_enabled", "Daily digest", "Prepare for a Telegram summary of your day or overdue tasks."],
            ] as Array<[BooleanPreferenceKey, string, string]>).map(([key, label, description]) => (
              <label key={key} className="flex items-start gap-3 rounded-lg border border-border/70 p-4">
                <Checkbox
                  checked={preferences[key]}
                  onCheckedChange={(checked) => setBooleanPreference(key, Boolean(checked))}
                />
                <span className="space-y-1">
                  <span className="block text-sm font-medium text-foreground">{label}</span>
                  <span className="block text-xs text-muted-foreground">{description}</span>
                </span>
              </label>
            ))}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <label htmlFor="quiet-hours-start" className="text-sm font-medium">Quiet hours start</label>
              <Input
                id="quiet-hours-start"
                placeholder="22:00"
                value={preferences.quiet_hours_start}
                onChange={(event) => setPreference("quiet_hours_start", event.target.value)}
              />
              <p className="text-xs text-muted-foreground">Optional. Stored now for later scheduling rules.</p>
            </div>
            <div className="space-y-2">
              <label htmlFor="quiet-hours-end" className="text-sm font-medium">Quiet hours end</label>
              <Input
                id="quiet-hours-end"
                placeholder="07:00"
                value={preferences.quiet_hours_end}
                onChange={(event) => setPreference("quiet_hours_end", event.target.value)}
              />
              <p className="text-xs text-muted-foreground">Use `HH:MM` in your account timezone.</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <Button onClick={() => void savePreferences()} disabled={saving}>
              {saving ? "Saving..." : "Save Telegram preferences"}
            </Button>
            <Button variant="outline" onClick={() => void refreshSettings()}>
              <RefreshCw className="mr-2 h-4 w-4" /> Refresh
            </Button>
          </div>
        </CardContent>
      </Card>
      </> : null}
    </div>
  )
}
