"use client"

import { useCallback, useEffect, useState } from "react"
import { Bell, BellOff, RefreshCw, Send } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  disableWebPush, enableWebPush, loadWebPushState, testWebPush,
  webPushPermission, webPushSupport,
  type PushSupport, type WebPushState,
} from "@/lib/web-push"

export function WebPushSettings() {
  const [state, setState] = useState<WebPushState | null>(null)
  const [support, setSupport] = useState<PushSupport>("unsupported")
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("unsupported")
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<"enable" | "disable" | "test" | null>(null)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")

  const refresh = useCallback(async () => {
    setSupport(webPushSupport())
    setPermission(webPushPermission())
    const next = await loadWebPushState()
    setState(next)
    return next
  }, [])

  useEffect(() => {
    let active = true
    setSupport(webPushSupport())
    setPermission(webPushPermission())
    loadWebPushState().then((next) => { if (active) setState(next) })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "Could not load Web Push settings.") })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const enable = async () => {
    setError("")
    setMessage("")
    setBusy("enable")
    try {
      const result = await enableWebPush()
      if (result === "denied") setMessage("Notifications are blocked. Allow notifications for this site in your browser’s site settings, then refresh.")
      else if (result === "dismissed") setMessage("The permission request was dismissed. Choose Enable on this device when you’re ready.")
      else setMessage("Reminders are enabled on this device. Use Send test notification to check delivery.")
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not enable Web Push.")
      await refresh().catch(() => undefined)
    } finally {
      setPermission(webPushPermission())
      setBusy(null)
    }
  }

  const disable = async () => {
    setError("")
    setMessage("")
    setBusy("disable")
    try {
      await disableWebPush()
      setMessage("Reminders are disabled on this device. Your other devices and Telegram settings are unchanged.")
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not disable Web Push.")
    } finally {
      await refresh().catch(() => undefined)
      setBusy(null)
    }
  }

  const test = async () => {
    if (!state?.subscription_id) return
    setError("")
    setMessage("")
    setBusy("test")
    try {
      await testWebPush(state.subscription_id)
      setMessage("The test was accepted by the push service. Check this device’s notifications; acceptance does not confirm it was displayed.")
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not send the test notification.")
      await refresh().catch(() => undefined)
    } finally {
      setBusy(null)
    }
  }

  const subscribed = state?.subscription_id !== null && state?.subscription_id !== undefined
  const ready = support === "supported" && state?.config.configured && permission !== "denied"

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Bell aria-hidden="true" /> Web Push reminders</CardTitle>
        <CardDescription>Receive task reminders directly on this device, even when Jotty is not open.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {loading ? (
          <div className="flex flex-col gap-2" role="status" aria-label="Loading Web Push settings">
            <Skeleton className="h-5 w-52" /><Skeleton className="h-5 w-full" />
          </div>
        ) : (
          <>
            <p className="text-sm font-medium">{subscribed ? "Enabled on this device" : "Not enabled on this device"}</p>
            {support === "needs-https" ? (
              <p className="text-sm text-muted-foreground">Open Jotty using a trusted HTTPS address to enable Web Push. A plain HTTP address on your local network cannot receive browser push notifications.</p>
            ) : support === "ios-install" ? (
              <p className="text-sm text-muted-foreground">On iPhone or iPad, open Jotty in Safari, choose Share → Add to Home Screen, then open the installed app to enable notifications.</p>
            ) : support === "unsupported" ? (
              <p className="text-sm text-muted-foreground">This browser does not support Web Push. Try a supported browser or use Telegram reminders below.</p>
            ) : permission === "denied" ? (
              <p className="text-sm text-muted-foreground">Notifications are blocked for this site. Allow them in your browser’s site settings, then refresh this page.</p>
            ) : !state?.config.configured ? (
              <p className="text-sm text-muted-foreground">Web Push is not configured on this server yet. Ask the administrator to configure its push keys.</p>
            ) : (
              <p className="text-sm text-muted-foreground">Enable reminders separately on each browser or device. Your browser and operating system control how and when notifications are displayed.</p>
            )}
            {state && state.config.subscription_count > 0 ? <p className="text-xs text-muted-foreground">{state.config.subscription_count} {state.config.subscription_count === 1 ? "device is" : "devices are"} registered to your account.</p> : null}
          </>
        )}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {message ? <p role="status" className="text-sm text-muted-foreground">{message}</p> : null}
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        {subscribed ? (
          <>
            <Button variant="outline" disabled={busy !== null || loading} onClick={() => void disable()}><BellOff data-icon="inline-start" />{busy === "disable" ? "Disabling…" : "Disable on this device"}</Button>
            <Button disabled={busy !== null || loading || !ready} onClick={() => void test()}><Send data-icon="inline-start" />{busy === "test" ? "Sending…" : "Send test notification"}</Button>
          </>
        ) : <Button disabled={busy !== null || loading || !ready} onClick={() => void enable()}><Bell data-icon="inline-start" />{busy === "enable" ? "Enabling…" : "Enable on this device"}</Button>}
        <Button variant="ghost" disabled={busy !== null || loading} onClick={() => { setError(""); void refresh().catch((reason) => setError(reason instanceof Error ? reason.message : "Could not refresh Web Push settings.")) }}><RefreshCw data-icon="inline-start" />Refresh</Button>
      </CardFooter>
    </Card>
  )
}
