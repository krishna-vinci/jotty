"use client"

import { TelegramSettingsPanel } from "@/components/telegram/telegram-settings"
import { WebPushSettings } from "@/components/web-push-settings"

export default function NotificationsSettingsPage() {
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">Notifications</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Enable browser reminders on each device, or connect Telegram as an optional notification channel.
        </p>
      </div>

      <WebPushSettings />

      <TelegramSettingsPanel />
    </div>
  )
}
