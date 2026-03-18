"use client"

import { useEffect, useState } from "react"
import { Monitor, Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useUserPreferences } from "@/components/user-preferences-provider"
import { fetchApiClient } from "@/lib/api-client"
import { getBrowserTimezone, getTimezoneOptions, normalizeTimezoneName } from "@/lib/timezone-options"
import type { UserProfile } from "@/lib/types"

export default function GeneralSettingsPage() {
  const { setTheme } = useTheme()
  const { setTimezone: setPreferredTimezone } = useUserPreferences()
  const [user, setUser] = useState<UserProfile | null>(null)
  const [timezone, setTimezone] = useState("UTC")
  const [browserTimezone, setBrowserTimezone] = useState("UTC")
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const timezoneOptions = getTimezoneOptions([timezone, browserTimezone, user?.timezone])

  useEffect(() => {
    setBrowserTimezone(getBrowserTimezone())

    const loadUser = async () => {
      const response = await fetchApiClient("/v1/auth/me")
      if (response.ok) {
        const payload = (await response.json()) as UserProfile
        const normalizedTimezone = normalizeTimezoneName(payload.timezone)
        setUser(payload)
        setTimezone(normalizedTimezone)
      }
    }

    void loadUser()
  }, [])

  const handleTimezoneSave = async () => {
    setSaving(true)
    setMessage(null)
    try {
      const response = await fetchApiClient("/v1/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timezone: normalizeTimezoneName(timezone) }),
      })

      if (!response.ok) {
        const detail = await response.text()
        setMessage(detail || "Failed to update timezone")
        return
      }

      const updated = (await response.json()) as UserProfile
      const normalizedTimezone = normalizeTimezoneName(updated.timezone)
      setUser(updated)
      setTimezone(normalizedTimezone)
      setPreferredTimezone(normalizedTimezone)
      setMessage("Timezone updated")
    } catch {
      setMessage("Failed to update timezone")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="max-w-2xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold">General Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Manage your account and appearance preferences.</p>
      </div>

      <section className="space-y-5 rounded-xl border border-border p-6">
        <div>
          <h2 className="text-base font-semibold">Personal Information</h2>
          <p className="text-sm text-muted-foreground">Your account details.</p>
        </div>

        <div className="grid gap-4">
          <div className="grid items-center gap-4 md:grid-cols-[140px_1fr]">
            <label htmlFor="username" className="text-sm font-medium text-muted-foreground">Username</label>
            <input id="username" type="text" value={user?.username ?? ""} disabled className="w-full cursor-not-allowed rounded-md border border-input bg-muted/40 px-3 py-2 text-sm text-muted-foreground" />
          </div>
          <div className="grid items-center gap-4 md:grid-cols-[140px_1fr]">
            <label htmlFor="email" className="text-sm font-medium text-muted-foreground">Email</label>
            <input id="email" type="email" value={user?.email ?? ""} disabled className="w-full cursor-not-allowed rounded-md border border-input bg-muted/40 px-3 py-2 text-sm text-muted-foreground" />
          </div>
        </div>

        <p className="text-xs text-muted-foreground">Username and email changes are not available yet.</p>
      </section>

      <section className="space-y-5 rounded-xl border border-border p-6">
        <div>
          <h2 className="text-base font-semibold">Time Zone</h2>
          <p className="text-sm text-muted-foreground">Choose the timezone used for your due dates and scheduling.</p>
        </div>

        <div className="grid gap-4 md:grid-cols-[1fr_auto] md:items-end">
          <div className="space-y-2">
            <label htmlFor="timezone" className="text-sm font-medium">Timezone</label>
            <Input
              id="timezone"
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
              list="timezone-options"
              placeholder="UTC"
              autoComplete="off"
            />
            <datalist id="timezone-options">
              {timezoneOptions.map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
            <p className="text-xs text-muted-foreground">
              Stored per user and applied only to how your dates are shown and edited. Browser suggestion: {browserTimezone}.
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setTimezone(browserTimezone)} disabled={saving}>
              Use browser timezone
            </Button>
            <Button onClick={() => void handleTimezoneSave()} disabled={saving || !timezone.trim()}>
              {saving ? "Saving..." : "Save timezone"}
            </Button>
          </div>
        </div>

        {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
      </section>

      <section className="space-y-5 rounded-xl border border-border p-6">
        <div>
          <h2 className="text-base font-semibold">Appearance</h2>
          <p className="text-sm text-muted-foreground">Choose how Jotty looks.</p>
        </div>

        <div className="flex flex-wrap gap-3">
          <Button variant="outline" onClick={() => setTheme("light")} className="gap-2">
            <Sun className="h-4 w-4" />
            Light
          </Button>
          <Button variant="outline" onClick={() => setTheme("dark")} className="gap-2">
            <Moon className="h-4 w-4" />
            Dark
          </Button>
          <Button variant="outline" onClick={() => setTheme("system")} className="gap-2">
            <Monitor className="h-4 w-4" />
            System
          </Button>
        </div>
      </section>
    </div>
  )
}
