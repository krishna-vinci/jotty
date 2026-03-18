"use client"

import { useEffect, useState } from "react"
import Image from "next/image"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { fetchApiClient } from "@/lib/api-client"
import type { TotpEnrollment, TotpStatus } from "@/lib/types"

export default function SecurityPage() {
  const [totpStatus, setTotpStatus] = useState<TotpStatus | null>(null)
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null)
  const [qrCodeUrl, setQrCodeUrl] = useState<string | null>(null)
  const [passcode, setPasscode] = useState("")
  const [totpMsg, setTotpMsg] = useState("")
  const [totpError, setTotpError] = useState("")
  const [totpLoading, setTotpLoading] = useState(false)

  const [currentPw, setCurrentPw] = useState("")
  const [newPw, setNewPw] = useState("")
  const [confirmPw, setConfirmPw] = useState("")
  const [pwMsg, setPwMsg] = useState("")
  const [pwError, setPwError] = useState("")
  const [pwLoading, setPwLoading] = useState(false)

  useEffect(() => {
    const loadStatus = async () => {
      const response = await fetchApiClient("/v1/totp")
      if (response.ok) {
        setTotpStatus((await response.json()) as TotpStatus)
      } else {
        setTotpStatus({ enabled: false, enrolled: false })
      }
    }

    void loadStatus()

    return () => {
      if (qrCodeUrl) {
        URL.revokeObjectURL(qrCodeUrl)
      }
    }
  }, [qrCodeUrl])

  const loadQrCode = async () => {
    const response = await fetchApiClient("/v1/totp/qrcode")
    if (!response.ok) {
      throw new Error(await response.text())
    }

    const blob = await response.blob()
    const objectUrl = URL.createObjectURL(blob)
    setQrCodeUrl((current) => {
      if (current) {
        URL.revokeObjectURL(current)
      }
      return objectUrl
    })
  }

  const enroll = async () => {
    setTotpError("")
    setTotpMsg("")
    setTotpLoading(true)

    try {
      const response = await fetchApiClient("/v1/totp/enroll", { method: "POST" })
      if (!response.ok) {
        throw new Error(await response.text())
      }

      const data = (await response.json()) as TotpEnrollment
      setEnrollment(data)
      setTotpStatus({ enrolled: true, enabled: false })
      await loadQrCode()
    } catch (error) {
      setTotpError(error instanceof Error ? error.message : "Could not enroll in 2FA")
    } finally {
      setTotpLoading(false)
    }
  }

  const enable = async () => {
    setTotpError("")
    setTotpMsg("")
    setTotpLoading(true)

    try {
      const response = await fetchApiClient("/v1/totp/enable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      })
      if (!response.ok) {
        throw new Error(await response.text())
      }

      setTotpStatus({ enrolled: true, enabled: true })
      setEnrollment(null)
      setPasscode("")
      setTotpMsg("2FA enabled successfully.")
    } catch (error) {
      setTotpError(error instanceof Error ? error.message : "Invalid verification code")
    } finally {
      setTotpLoading(false)
    }
  }

  const disable = async () => {
    setTotpError("")
    setTotpMsg("")
    setTotpLoading(true)

    try {
      const response = await fetchApiClient("/v1/totp/disable", { method: "DELETE" })
      if (!response.ok) {
        throw new Error(await response.text())
      }

      setTotpStatus({ enrolled: false, enabled: false })
      setEnrollment(null)
      setPasscode("")
      setQrCodeUrl((current) => {
        if (current) {
          URL.revokeObjectURL(current)
        }
        return null
      })
      setTotpMsg("2FA disabled.")
    } catch (error) {
      setTotpError(error instanceof Error ? error.message : "Could not disable 2FA")
    } finally {
      setTotpLoading(false)
    }
  }

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault()
    setPwMsg("")
    setPwError("")

    if (newPw !== confirmPw) {
      setPwError("Passwords do not match")
      return
    }

    setPwLoading(true)
    try {
      const response = await fetchApiClient("/v1/auth/me/password", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current_password: currentPw, new_password: newPw }),
      })

      if (!response.ok) {
        throw new Error(await response.text())
      }

      setPwMsg("Password changed successfully.")
      setCurrentPw("")
      setNewPw("")
      setConfirmPw("")
    } catch (error) {
      setPwError(error instanceof Error ? error.message : "Could not change password")
    } finally {
      setPwLoading(false)
    }
  }

  return (
    <div className="max-w-xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Security Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Manage your password and two-factor authentication.</p>
      </div>

      <section className="space-y-4 rounded-xl border border-border p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold">Two-Factor Authentication</h2>
            <p className="text-sm text-muted-foreground">Add an extra layer of security to your account.</p>
          </div>
          <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${totpStatus?.enabled ? "bg-emerald-500/15 text-emerald-700" : "bg-muted text-muted-foreground"}`}>
            {totpStatus?.enabled ? "Enabled" : "Disabled"}
          </span>
        </div>

        {totpMsg ? <div className="rounded-md border border-emerald-500/20 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-700">{totpMsg}</div> : null}
        {totpError ? <div className="rounded-md border border-destructive/20 bg-destructive/10 px-4 py-2 text-sm text-destructive">{totpError}</div> : null}

        {totpStatus?.enabled ? (
          <Button type="button" variant="outline" onClick={() => void disable()} disabled={totpLoading}>
            {totpLoading ? "Disabling..." : "Disable 2FA"}
          </Button>
        ) : enrollment ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Scan this QR code with your authenticator app, then enter the 6-digit code to finish setup.
            </p>

            {qrCodeUrl ? (
              <div className="flex justify-center rounded-xl bg-white p-3">
                <Image src={qrCodeUrl} alt="TOTP QR Code" width={192} height={192} unoptimized className="h-48 w-48" />
              </div>
            ) : null}

            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer hover:text-foreground">Manual entry key</summary>
              <code className="mt-2 block break-all rounded bg-muted px-2 py-1 font-mono">{enrollment.secret}</code>
            </details>

            <div className="space-y-2">
              <label htmlFor="totp-code" className="text-sm font-medium">Verification Code</label>
              <Input
                id="totp-code"
                value={passcode}
                onChange={(event) => setPasscode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                placeholder="000000"
                className="text-center font-mono text-xl tracking-[0.35em]"
              />
            </div>

            <Button type="button" onClick={() => void enable()} disabled={totpLoading || passcode.length !== 6} className="w-full">
              {totpLoading ? "Enabling..." : "Enable 2FA"}
            </Button>
          </div>
        ) : (
          <Button type="button" onClick={() => void enroll()} disabled={totpLoading}>
            {totpLoading ? "Generating..." : totpStatus?.enrolled ? "Resume 2FA Setup" : "Set Up 2FA"}
          </Button>
        )}
      </section>

      <section className="space-y-4 rounded-xl border border-border p-6">
        <div>
          <h2 className="text-base font-semibold">Change Password</h2>
          <p className="text-sm text-muted-foreground">Update your account password.</p>
        </div>

        {pwMsg ? <div className="rounded-md border border-emerald-500/20 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-700">{pwMsg}</div> : null}
        {pwError ? <div className="rounded-md border border-destructive/20 bg-destructive/10 px-4 py-2 text-sm text-destructive">{pwError}</div> : null}

        <form onSubmit={(event) => void changePassword(event)} className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="current-pw" className="text-sm font-medium">Current Password</label>
            <Input id="current-pw" type="password" value={currentPw} onChange={(event) => setCurrentPw(event.target.value)} required autoComplete="current-password" />
          </div>
          <div className="space-y-1">
            <label htmlFor="new-pw" className="text-sm font-medium">New Password</label>
            <Input id="new-pw" type="password" value={newPw} onChange={(event) => setNewPw(event.target.value)} required minLength={8} autoComplete="new-password" />
          </div>
          <div className="space-y-1">
            <label htmlFor="confirm-pw" className="text-sm font-medium">Confirm New Password</label>
            <Input id="confirm-pw" type="password" value={confirmPw} onChange={(event) => setConfirmPw(event.target.value)} required autoComplete="new-password" />
          </div>
          <Button type="submit" disabled={pwLoading}>
            {pwLoading ? "Saving..." : "Update Password"}
          </Button>
        </form>
      </section>
    </div>
  )
}
