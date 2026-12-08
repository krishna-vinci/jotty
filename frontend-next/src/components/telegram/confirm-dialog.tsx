"use client"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

export function ConfirmDialog({
  open, onOpenChange, title, description, confirmLabel, busy, onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  busy: boolean
  onConfirm: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button variant="destructive" onClick={onConfirm} disabled={busy}>{busy ? "Working..." : confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function InlineMessage({ kind, children }: { kind: "error" | "success" | "info"; children: React.ReactNode }) {
  const tone = kind === "error" ? "text-destructive" : kind === "success" ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
  return (
    <p role={kind === "error" ? "alert" : "status"} className={`text-sm break-words ${tone}`}>
      {children}
    </p>
  )
}
