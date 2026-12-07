"use client"

import { Loader2 } from "lucide-react"

import { ChatMarkdown } from "@/components/chat/chat-markdown"
import { ProposalCard } from "@/components/chat/proposal-card"
import { Button } from "@/components/ui/button"
import type { ChatMessage } from "@/lib/chat-stream"

interface ChatMessagesProps {
  messages: ChatMessage[]
  timezone: string
  proposalBusyId: number | null
  proposalErrors: Record<number, string>
  onRetry: (turnId: string) => void
  onApply: (proposalId: number, keys: string[]) => void
  onDismiss: (proposalId: number) => void
  onAskAgain: (summary: string) => void
}

export function ChatMessages({
  messages,
  timezone,
  proposalBusyId,
  proposalErrors,
  onRetry,
  onApply,
  onDismiss,
  onAskAgain,
}: ChatMessagesProps) {
  const lastId = messages.length ? messages[messages.length - 1].id : null
  return (
    <div className="flex flex-col gap-5">
      {messages.map((message) => {
        if (message.role === "user") {
          return (
            <div
              key={message.id}
              data-message-role="user"
              className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-muted px-3.5 py-2 text-sm"
            >
              {message.text}
            </div>
          )
        }
        const proposal = message.proposal
        return (
          <div key={message.id} data-message-role="assistant" data-status={message.status} className="max-w-full space-y-3">
            {message.text ? <ChatMarkdown text={message.text} /> : null}
            {message.status === "running" ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                <span data-testid="tool-status">{message.toolLabel || (message.text ? "Writing" : "Thinking")}</span>
              </p>
            ) : null}
            {message.status === "stopped" ? <p className="text-xs text-muted-foreground">Stopped</p> : null}
            {message.status === "error" ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                <span className="min-w-0 flex-1 break-words">{message.error || "The assistant could not answer."}</span>
                {message.id === lastId ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => onRetry(message.turn_id)}>
                    Retry
                  </Button>
                ) : null}
              </div>
            ) : null}
            {proposal ? (
              <ProposalCard
                key={proposal.id}
                proposal={proposal}
                timezone={timezone}
                busy={proposalBusyId === proposal.id}
                error={proposalErrors[proposal.id] ?? null}
                onApply={(keys) => onApply(proposal.id, keys)}
                onDismiss={() => onDismiss(proposal.id)}
                onAskAgain={() => onAskAgain(proposal.summary)}
              />
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
