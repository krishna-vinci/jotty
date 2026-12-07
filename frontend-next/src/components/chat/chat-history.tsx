"use client"

import { useState } from "react"
import { History, Trash2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { ConversationSummary } from "@/lib/chat-api"
import { formatRelativeTime } from "@/lib/relative-time"
import { cn } from "@/lib/utils"

interface ChatHistoryProps {
  conversations: ConversationSummary[]
  currentId: number | null
  onOpen: (id: number) => void
  onDelete: (id: number) => Promise<boolean>
}

export function ChatHistory({ conversations, currentId, onOpen, onDelete }: ChatHistoryProps) {
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState<ConversationSummary | null>(null)
  const [pending, setPending] = useState(false)

  const confirmDelete = async () => {
    if (!confirming) return
    setPending(true)
    try {
      if (await onDelete(confirming.id)) setConfirming(null)
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button type="button" variant="outline" size="sm" />}>
          <History /> History
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[min(20rem,calc(100vw-2rem))] gap-1 p-1.5">
          {conversations.length === 0 ? <p className="px-2 py-3 text-center text-xs text-muted-foreground">No chats yet</p> : null}
          <ul className="max-h-80 overflow-y-auto">
            {conversations.map((conversation) => (
              <li key={conversation.id} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    onOpen(conversation.id)
                  }}
                  className={cn(
                    "min-w-0 flex-1 rounded-md px-2 py-1.5 text-left hover:bg-accent",
                    conversation.id === currentId && "bg-accent",
                  )}
                >
                  <span className="block truncate text-sm">{conversation.title || "New chat"}</span>
                  <span className="block text-xs text-muted-foreground">{formatRelativeTime(conversation.updated_at)}</span>
                </button>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 shrink-0 text-muted-foreground"
                  aria-label={`Delete chat ${conversation.title || "New chat"}`}
                  onClick={() => setConfirming(conversation)}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>

      <Dialog open={!!confirming} onOpenChange={(next) => (next ? undefined : setConfirming(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this chat?</DialogTitle>
            <DialogDescription>
              {confirming?.title || "New chat"} and its proposals are deleted. Tasks that were already changed stay as they are.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirming(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={pending} onClick={() => void confirmDelete()}>
              {pending ? "Deleting..." : "Delete chat"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
