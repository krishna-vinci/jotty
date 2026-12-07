"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import Link from "next/link"
import { Plus, X } from "lucide-react"
import { toast } from "sonner"

import { ChatComposer } from "@/components/chat/chat-composer"
import { ChatHistory } from "@/components/chat/chat-history"
import { ChatMessages } from "@/components/chat/chat-messages"
import { useUserPreferences } from "@/components/user-preferences-provider"
import { Button } from "@/components/ui/button"
import { fetchApiClient } from "@/lib/api-client"
import { readApiError } from "@/lib/api-errors"
import { notifyProjectsChanged } from "@/lib/app-events"
import {
  applyProposal,
  createConversation,
  deleteConversation,
  dismissProposal,
  getChatStatus,
  getConversation,
  listConversations,
  pollUntilIdle,
  readEventStream,
  sendMessage,
  type ChatStatus,
  type ConversationSummary,
} from "@/lib/chat-api"
import {
  markRunningStopped,
  newTurnId,
  reduceStreamEvent,
  type ChatMessage,
  type ChatProposal,
} from "@/lib/chat-stream"
import type { Project } from "@/lib/types"

const STARTERS = [
  { label: "Plan today", text: "What should I tackle today?", send: true },
  { label: "What is overdue?", text: "What is overdue?", send: true },
  { label: "Break down a project", text: "Break down this project into tasks: ", send: false },
]

const STOPPED_BY_USER = "stopped by user"
const APPLY_UNCERTAIN = "Could not confirm whether the changes were applied. Check your tasks, then try again."

function scrollParent(element: HTMLElement | null): HTMLElement | null {
  for (let node = element?.parentElement ?? null; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY
    if (overflow === "auto" || overflow === "scroll") return node
  }
  return null
}

function SetupNotice({ status, onRecheck }: { status: ChatStatus; onRecheck: () => void }) {
  const text = {
    disabled: "The assistant is turned off for this installation.",
    no_model: "No model is selected for the assistant yet.",
    unavailable: "The selected model is not responding right now.",
    ready: "",
  }[status.state]
  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-4 text-sm" data-testid="chat-setup">
      <p className="font-medium">{text}</p>
      {status.is_admin ? (
        <p className="text-muted-foreground">
          Choose or check the model in{" "}
          <Link href="/settings/models" className="text-primary underline underline-offset-2">
            Settings &gt; Models
          </Link>
          .
        </p>
      ) : (
        <p className="text-muted-foreground">Ask your administrator.</p>
      )}
      {status.state === "unavailable" ? (
        <Button type="button" size="sm" variant="outline" onClick={onRecheck}>
          Check again
        </Button>
      ) : null}
    </div>
  )
}

export function ChatClient({ initialProjectId }: { initialProjectId: number | null }) {
  const { timezone } = useUserPreferences()
  const [status, setStatus] = useState<ChatStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [conversationId, setConversationId] = useState<number | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState("")
  const [projectId, setProjectId] = useState<number | null>(initialProjectId)
  const [projectName, setProjectName] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [polling, setPolling] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState("")
  const [proposalBusyId, setProposalBusyId] = useState<number | null>(null)
  const [proposalErrors, setProposalErrors] = useState<Record<number, string>>({})

  const rootRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const streamRef = useRef<AbortController | null>(null)
  const pollRef = useRef<AbortController | null>(null)
  const pinnedRef = useRef(true)
  const localIdRef = useRef(0)

  // ---- scrolling: follow new content only while the reader is near the bottom ----
  useEffect(() => {
    const scroller = scrollParent(rootRef.current)
    if (!scroller) return
    const onScroll = () => {
      pinnedRef.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120
    }
    scroller.addEventListener("scroll", onScroll, { passive: true })
    return () => scroller.removeEventListener("scroll", onScroll)
  }, [])

  useLayoutEffect(() => {
    if (!pinnedRef.current) return
    const scroller = scrollParent(rootRef.current)
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  }, [messages])

  const stopWork = useCallback(() => {
    streamRef.current?.abort()
    pollRef.current?.abort()
  }, [])

  useEffect(() => stopWork, [stopWork])

  // ---- loading ----
  const openConversation = useCallback(async (id: number) => {
    streamRef.current?.abort()
    pollRef.current?.abort()
    setPolling(false)
    const conversation = await getConversation(id)
    pinnedRef.current = true
    setConversationId(conversation.id)
    setMessages(conversation.messages)
    setProposalErrors({})
    setNotice(null)
    setProjectId(null)
    if (conversation.running) void watch(conversation.id)
    // watch is a stable function declared below and only reads refs and setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const next = await getChatStatus()
      setStatus(next)
      if (next.state !== "ready") return
      const list = await listConversations()
      setConversations(list)
      if (initialProjectId === null && list.length) await openConversation(list[0].id)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load the assistant")
    } finally {
      setLoading(false)
    }
  }, [initialProjectId, openConversation])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (projectId === null) {
      setProjectName(null)
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const response = await fetchApiClient("/v1/projects")
        if (!response.ok || cancelled) return
        const found = ((await response.json()) as Project[]).find((project) => project.id === projectId)
        if (cancelled) return
        if (found) setProjectName(found.name)
        else setProjectId(null)
      } catch {
        // the chip falls back to the project number
      }
    })()
    return () => {
      cancelled = true
    }
  }, [projectId])

  const refreshList = useCallback(() => {
    void listConversations().then(setConversations, () => undefined)
  }, [])

  // ---- sending ----
  async function watch(id: number) {
    pollRef.current?.abort()
    const controller = new AbortController()
    pollRef.current = controller
    setPolling(true)
    const final = await pollUntilIdle(id, controller.signal, (conversation) => setMessages(conversation.messages))
    if (controller.signal.aborted) return
    setPolling(false)
    if (!final) {
      setNotice("The assistant is taking too long. Reload the page to check again.")
      return
    }
    const last = final.messages[final.messages.length - 1]
    if (last?.role === "assistant" && last.status === "done") setAnnouncement(last.text)
    refreshList()
  }

  const send = async (text: string, retryTurnId?: string) => {
    const trimmed = text.trim()
    if (!trimmed || sending || polling || status?.state !== "ready") return
    const turnId = newTurnId()
    const stamp = new Date().toISOString()
    const base = { turn_id: turnId, error: null, tasks: [], proposal: null, created_at: stamp, local: true }
    localIdRef.current += 2
    const userId = -localIdRef.current
    const controller = new AbortController()
    streamRef.current = controller
    pinnedRef.current = true
    setNotice(null)
    setAnnouncement("")
    setSending(true)
    setMessages((current) => [
      ...current.filter((item) => !(retryTurnId && item.local && item.turn_id === retryTurnId)),
      { ...base, id: userId, role: "user", text: trimmed, status: "done" },
    ])
    let id = conversationId
    let streamed = false
    try {
      if (id === null) {
        const created = await createConversation()
        id = created.id
        setConversationId(id)
        setConversations((current) => [created, ...current])
      }
      const response = await sendMessage(
        id,
        { turn_id: turnId, text: trimmed, ...(projectId !== null ? { project_id: projectId } : {}) },
        controller.signal,
      )
      if (response.status === 409) {
        setMessages((current) => current.filter((item) => item.turn_id !== turnId))
        setDraft((current) => current || trimmed)
        setNotice("The assistant is still answering a previous message.")
        await watch(id)
        return
      }
      if (!response.ok) throw await readApiError(response, "The assistant could not answer.")
      streamed = true
      const finished = await readEventStream(response, (event) => {
        setMessages((current) => reduceStreamEvent(current, event))
        if (event.type === "message" && event.message.status === "done") setAnnouncement(event.message.text)
      })
      if (finished) refreshList()
      else await watch(id)
    } catch (error) {
      if (controller.signal.aborted) {
        // Leaving the chat also aborts, and then these messages are no longer on screen.
        if (controller.signal.reason !== STOPPED_BY_USER) return
        setMessages((current) =>
          current.some((item) => item.turn_id === turnId && item.role === "assistant")
            ? markRunningStopped(current)
            : [...current, { ...base, id: userId - 1, role: "assistant", text: "", status: "stopped" }],
        )
      } else if (streamed && id !== null) {
        await watch(id)
      } else {
        setMessages((current) => [
          ...current,
          {
            ...base,
            id: userId - 1,
            role: "assistant",
            text: "",
            status: "error",
            error: error instanceof Error && error.message ? error.message : "The assistant could not answer.",
          },
        ])
      }
    } finally {
      setSending(false)
    }
  }

  const submit = () => {
    const text = draft
    setDraft("")
    void send(text)
  }

  const retry = (turnId: string) => {
    const original = messages.find((item) => item.turn_id === turnId && item.role === "user")
    if (original) void send(original.text, turnId)
  }

  // ---- proposals ----
  const replaceProposal = (proposal: ChatProposal) => {
    setMessages((current) => current.map((item) => (item.proposal?.id === proposal.id ? { ...item, proposal } : item)))
    if (proposal.status === "applied" && proposal.result?.project_id) notifyProjectsChanged()
  }

  const setProposalError = (id: number, message: string | null) =>
    setProposalErrors((current) => {
      const next = { ...current }
      if (message) next[id] = message
      else delete next[id]
      return next
    })

  const reconcile = async (proposalId: number) => {
    try {
      if (conversationId === null) throw new Error("no conversation")
      const conversation = await getConversation(conversationId)
      setMessages(conversation.messages)
      const proposal = conversation.messages.find((item) => item.proposal?.id === proposalId)?.proposal
      if (proposal?.status === "applied" && proposal.result?.project_id) notifyProjectsChanged()
      if (!proposal || proposal.status === "pending") setProposalError(proposalId, APPLY_UNCERTAIN)
    } catch {
      setProposalError(proposalId, APPLY_UNCERTAIN)
    }
  }

  const apply = async (proposalId: number, keys: string[]) => {
    setProposalBusyId(proposalId)
    setProposalError(proposalId, null)
    try {
      const response = await applyProposal(proposalId, keys)
      if (response.ok) {
        replaceProposal((await response.json()) as ChatProposal)
      } else if (response.status === 409) {
        const data = (await response.json().catch(() => null)) as { detail?: string; proposal?: ChatProposal } | null
        if (data?.proposal) replaceProposal({ ...data.proposal, error: data.proposal.error ?? data.detail ?? null })
        else setProposalError(proposalId, data?.detail || "These changes can no longer be applied.")
      } else if (response.status >= 500) {
        await reconcile(proposalId)
      } else {
        setProposalError(proposalId, (await readApiError(response, "Could not apply the changes.")).message)
      }
    } catch {
      await reconcile(proposalId)
    } finally {
      setProposalBusyId(null)
    }
  }

  const dismiss = async (proposalId: number) => {
    setProposalBusyId(proposalId)
    setProposalError(proposalId, null)
    try {
      replaceProposal(await dismissProposal(proposalId))
    } catch (error) {
      setProposalError(proposalId, error instanceof Error ? error.message : "Could not dismiss the proposal.")
    } finally {
      setProposalBusyId(null)
    }
  }

  const askAgain = (summary: string) => {
    setDraft(`Some tasks changed. Please check again and propose this once more: ${summary}`)
    textareaRef.current?.focus()
  }

  // ---- chat management ----
  const newChat = () => {
    stopWork()
    setSending(false)
    setPolling(false)
    setConversationId(null)
    setMessages([])
    setDraft("")
    setNotice(null)
    setProjectId(null)
    setProposalErrors({})
    window.history.replaceState(null, "", "/chat")
    textareaRef.current?.focus()
  }

  const removeConversation = async (id: number) => {
    try {
      await deleteConversation(id)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete the chat")
      return false
    }
    setConversations((current) => current.filter((item) => item.id !== id))
    if (id === conversationId) newChat()
    return true
  }

  const ready = status?.state === "ready"
  const showEmpty = ready && !loading && !loadError && messages.length === 0

  return (
    <div ref={rootRef} className="mx-auto flex min-h-[calc(100dvh-14rem)] md:min-h-[calc(100dvh-7.5rem)] w-full max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Assistant</h1>
          {ready && status?.model ? <p className="text-xs text-muted-foreground">Model: {status.model}</p> : null}
        </div>
        {ready ? (
          <div className="flex items-center gap-2">
            <ChatHistory conversations={conversations} currentId={conversationId} onOpen={(id) => void openConversation(id).catch(() => toast.error("Could not open the chat"))} onDelete={removeConversation} />
            <Button type="button" variant="outline" size="sm" onClick={newChat}>
              <Plus /> New chat
            </Button>
          </div>
        ) : null}
      </div>

      {loadError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <span className="flex-1">{loadError}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      ) : null}

      {status && !ready ? <SetupNotice status={status} onRecheck={() => void load()} /> : null}

      <div className="flex-1">
        {showEmpty ? (
          <div className="space-y-4 py-6" data-testid="chat-empty">
            <p className="text-sm text-muted-foreground">Ask about your tasks, or have the assistant propose changes you review before anything happens.</p>
            <div className="flex flex-wrap gap-2">
              {STARTERS.map((starter) => (
                <Button
                  key={starter.label}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (starter.send) void send(starter.text)
                    else {
                      setDraft(starter.text)
                      textareaRef.current?.focus()
                    }
                  }}
                >
                  {starter.label}
                </Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Messages and the task details needed to answer are sent to {status?.model ?? "the selected model"}.
            </p>
          </div>
        ) : (
          <ChatMessages
            messages={messages}
            timezone={timezone}
            proposalBusyId={proposalBusyId}
            proposalErrors={proposalErrors}
            onRetry={retry}
            onApply={(id, keys) => void apply(id, keys)}
            onDismiss={(id) => void dismiss(id)}
            onAskAgain={askAgain}
          />
        )}
      </div>

      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>

      <div className="sticky bottom-0 z-10 space-y-2 bg-background pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2">
        {notice ? <p className="text-xs text-muted-foreground">{notice}</p> : null}
        {projectId !== null ? (
          <span className="inline-flex max-w-full items-center gap-1 rounded-full border bg-muted/40 py-0.5 pl-2.5 pr-1 text-xs" data-testid="project-chip">
            <span className="truncate">Project: {projectName ?? `#${projectId}`}</span>
            <button
              type="button"
              aria-label="Remove project"
              onClick={() => setProjectId(null)}
              className="rounded-full p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ) : null}
        <ChatComposer
          value={draft}
          onChange={setDraft}
          onSend={submit}
          onStop={() => streamRef.current?.abort(STOPPED_BY_USER)}
          streaming={sending}
          disabled={!ready || loading || polling}
          textareaRef={textareaRef}
        />
      </div>
    </div>
  )
}
