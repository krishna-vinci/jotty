"use client"

import { useEffect, useRef, useState } from "react"
import { ExternalLink, MessageCircle, Send, Unplug } from "lucide-react"

import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { parseServerDate } from "@/lib/relative-time"
import { errorMessage, telegramRequest } from "@/lib/telegram"
import type { TelegramChatIdResponse, TelegramLinkTokenResponse, TelegramSettings } from "@/lib/types"
import { ConfirmDialog, InlineMessage } from "./confirm-dialog"

const POLL_MS = 3000

type Pending =
  | { kind: "link"; expiresAt: number; url: string | null; code: string }
  | { kind: "chat-id"; expiresAt: number }

export function ChatCard({
  status, onStatus, refresh,
}: {
  status: TelegramSettings
  onStatus: (next: TelegramSettings) => void
  refresh: () => Promise<TelegramSettings | null>
}) {
  const [pending, setPending] = useState<Pending | null>(null)
  const [busy, setBusy] = useState<"link" | "chat-id" | "test" | "unlink" | null>(null)
  const [chatId, setChatId] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [confirmOpen, setConfirmOpen] = useState(false)
  const refreshRef = useRef(refresh)
  useEffect(() => { refreshRef.current = refresh }, [refresh])

  const botName = status.bot_username?.replace(/^@/, "") ?? null
  const ready = status.configured && status.bot_state !== "off"

  // Wait for the link to complete: refetch every few seconds until linked or expired.
  useEffect(() => {
    if (!pending) return
    let active = true
    const stop = (message: { error?: string; notice?: string }) => {
      setPending(null)
      setError(message.error ?? "")
      setNotice(message.notice ?? "")
    }
    const timer = setInterval(async () => {
      if (Date.now() >= pending.expiresAt) {
        if (active) stop({ error: "That request expired. Try again." })
        return
      }
      const next = await refreshRef.current()
      if (active && next?.linked) stop({ notice: "Telegram is connected." })
    }, POLL_MS)
    const expiry = setTimeout(() => {
      if (active) stop({ error: "That request expired. Try again." })
    }, Math.max(pending.expiresAt - Date.now(), 0) + 500)
    return () => { active = false; clearInterval(timer); clearTimeout(expiry) }
  }, [pending])

  const begin = () => { setError(""); setNotice("") }

  const requestLink = async () => {
    begin()
    setBusy("link")
    try {
      const result = await telegramRequest<TelegramLinkTokenResponse>("/link-token", { method: "POST" })
      setPending({ kind: "link", expiresAt: parseServerDate(result.expires_at).getTime(), url: result.link_url, code: result.link_code })
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(null)
    }
  }

  const requestChatId = async () => {
    begin()
    if (!/^[1-9][0-9]*$/.test(chatId.trim())) {
      setError("Enter the chat ID as a number, for example 123456789.")
      return
    }
    setBusy("chat-id")
    try {
      const result = await telegramRequest<TelegramChatIdResponse>("/chat-id", { method: "POST", body: { chat_id: chatId.trim() } })
      setPending({ kind: "chat-id", expiresAt: parseServerDate(result.expires_at).getTime() })
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(null)
    }
  }

  const sendTest = async () => {
    begin()
    setBusy("test")
    try {
      await telegramRequest<unknown>("/test", { method: "POST" })
      setNotice("Test message sent. Check Telegram.")
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(null)
    }
  }

  const disconnect = async () => {
    begin()
    setBusy("unlink")
    try {
      const next = await telegramRequest<TelegramSettings>("/link", { method: "DELETE" })
      setConfirmOpen(false)
      setPending(null)
      onStatus(next)
    } catch (reason) {
      setConfirmOpen(false)
      setError(errorMessage(reason))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><MessageCircle className="h-5 w-5" /> Your chat</CardTitle>
        <CardDescription>Connect your own Telegram chat to this account.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {status.linked ? (
          <div className="space-y-3">
            <p className="font-medium" data-testid="telegram-linked">
              Connected as {status.telegram_username ? `@${status.telegram_username.replace(/^@/, "")}` : `chat ${status.telegram_chat_id}`}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void sendTest()} disabled={busy !== null}>
                <Send className="h-4 w-4" /> {busy === "test" ? "Sending..." : "Send test"}
              </Button>
              <Button variant="outline" onClick={() => setConfirmOpen(true)} disabled={busy !== null}>
                <Unplug className="h-4 w-4" /> Disconnect
              </Button>
            </div>
          </div>
        ) : !ready ? (
          <p className="text-muted-foreground">Connect a bot first, then you can link your chat.</p>
        ) : (
          <div className="space-y-4">
            {pending?.kind === "link" ? (
              <div className="space-y-2" data-testid="telegram-waiting">
                {pending.url ? (
                  <a
                    className={buttonVariants()}
                    href={pending.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open Telegram <ExternalLink className="h-4 w-4" />
                  </a>
                ) : (
                  <p>Open {botName ? `@${botName}` : "the bot"} in Telegram and send <code>/start {pending.code}</code>.</p>
                )}
                <p className="text-muted-foreground">Press Start in the chat. This page updates when it is done.</p>
              </div>
            ) : (
              <Button onClick={() => void requestLink()} disabled={busy !== null || pending !== null}>
                {busy === "link" ? "Preparing..." : "Connect Telegram"}
              </Button>
            )}

            <details className="rounded-md border border-border/70 p-3">
              <summary className="cursor-pointer text-sm font-medium">Use a chat ID instead</summary>
              <form
                className="mt-3 space-y-2"
                onSubmit={(event) => { event.preventDefault(); void requestChatId() }}
              >
                <label htmlFor="telegram-chat-id" className="text-sm font-medium">Chat ID</label>
                <Input
                  id="telegram-chat-id"
                  inputMode="numeric"
                  autoComplete="off"
                  pattern="[0-9]*"
                  value={chatId}
                  onChange={(event) => setChatId(event.target.value)}
                  placeholder="123456789"
                />
                <p className="text-xs text-muted-foreground">
                  Send /start to {botName ? `@${botName}` : "your bot"} to see your chat ID.
                </p>
                <Button type="submit" variant="outline" disabled={busy !== null || pending !== null || !chatId.trim()}>
                  {busy === "chat-id" ? "Sending..." : "Send confirmation"}
                </Button>
                {pending?.kind === "chat-id" ? (
                  <p data-testid="telegram-waiting-chat-id" className="text-muted-foreground">
                    Press Connect in Telegram. This page updates when it is done.
                  </p>
                ) : null}
              </form>
            </details>
          </div>
        )}

        {error ? <InlineMessage kind="error">{error}</InlineMessage> : null}
        {notice ? <InlineMessage kind="success">{notice}</InlineMessage> : null}
      </CardContent>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Disconnect Telegram?"
        description="You stop getting Telegram messages from Jotty. You can connect again at any time."
        confirmLabel="Disconnect"
        busy={busy === "unlink"}
        onConfirm={() => void disconnect()}
      />
    </Card>
  )
}
