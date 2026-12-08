"use client"

import { useState } from "react"
import { Bot } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { botLink, errorMessage, telegramRequest } from "@/lib/telegram"
import type { TelegramSettings } from "@/lib/types"
import { ConfirmDialog, InlineMessage } from "./confirm-dialog"

export function BotCard({ status, onStatus }: { status: TelegramSettings; onStatus: (next: TelegramSettings) => void }) {
  const [token, setToken] = useState("")
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState("")

  const admin = status.can_manage_instance
  const showField = admin && (!status.configured || editing)
  const username = status.bot_username?.replace(/^@/, "") ?? null

  const save = async () => {
    if (!token.trim()) return
    setBusy(true)
    setError("")
    try {
      const next = await telegramRequest<TelegramSettings>("/bot", { method: "PUT", body: { token: token.trim() } })
      setToken("")
      setEditing(false)
      onStatus(next)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setRemoving(true)
    setError("")
    try {
      const next = await telegramRequest<TelegramSettings>("/bot", { method: "DELETE" })
      setConfirmOpen(false)
      setToken("")
      setEditing(false)
      onStatus(next)
    } catch (reason) {
      setConfirmOpen(false)
      setError(errorMessage(reason))
    } finally {
      setRemoving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><Bot className="h-5 w-5" /> Bot</CardTitle>
        <CardDescription>The Telegram bot that sends you reminders and answers your messages.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {status.configured ? (
          <div className="space-y-1">
            <p className="font-medium" data-testid="telegram-bot-status">
              {username ? (
                <>
                  <a className="text-primary underline-offset-4 hover:underline" href={botLink(username)} target="_blank" rel="noreferrer">@{username}</a>
                  {status.bot_state === "connecting" ? " is connecting..." : status.bot_state === "error" ? " has a problem" : " is connected"}
                </>
              ) : status.bot_state === "error" ? "The bot has a problem" : "Connecting to the bot..."}
            </p>
            {status.bot_state === "error" && status.bot_error ? <InlineMessage kind="error">{status.bot_error}</InlineMessage> : null}
            {status.token_source === "env" ? (
              <p className="text-muted-foreground">
                This bot&apos;s token comes from the server&apos;s configuration.{admin ? " Saving a token here replaces it." : ""}
              </p>
            ) : null}
          </div>
        ) : admin ? (
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>Open <a className="text-primary underline-offset-4 hover:underline" href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a> in Telegram.</li>
            <li>Send <code>/newbot</code> and follow the questions.</li>
            <li>Paste the token it gives you here.</li>
          </ol>
        ) : (
          <p className="text-muted-foreground">Ask your administrator to connect a Telegram bot.</p>
        )}

        {showField ? (
          <form
            className="space-y-2"
            onSubmit={(event) => { event.preventDefault(); void save() }}
          >
            <label htmlFor="telegram-bot-token" className="text-sm font-medium">Bot token</label>
            <Input
              id="telegram-bot-token"
              type="password"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="Paste the token from BotFather"
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy || !token.trim()}>
                {busy ? "Connecting..." : status.configured ? "Save token" : "Connect bot"}
              </Button>
              {editing ? (
                <Button type="button" variant="outline" disabled={busy} onClick={() => { setEditing(false); setToken(""); setError("") }}>
                  Cancel
                </Button>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              The token is stored in Jotty&apos;s database and included in its backups.
            </p>
          </form>
        ) : null}

        {admin && status.configured && !editing ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => { setEditing(true); setError("") }}>Change token</Button>
            {status.token_source === "settings" ? (
              <Button variant="outline" onClick={() => setConfirmOpen(true)}>Remove token</Button>
            ) : null}
          </div>
        ) : null}

        {error ? <InlineMessage kind="error">{error}</InlineMessage> : null}
      </CardContent>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Remove the bot token?"
        description="Telegram stops sending reminders and replying to messages until a token is added again."
        confirmLabel="Remove token"
        busy={removing}
        onConfirm={() => void remove()}
      />
    </Card>
  )
}
