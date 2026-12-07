"use client"

import { useState } from "react"
import Link from "next/link"
import { AlertTriangle, ArrowRight, Trash2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  applyLabel,
  defaultSelection,
  fieldLabel,
  formatChangeValue,
  selectedKeys,
  toggleRow,
  type ChatProposal,
  type ProposalRow,
} from "@/lib/chat-stream"
import { formatDateTimeInTimeZone } from "@/lib/timezone"
import { cn } from "@/lib/utils"

interface ProposalCardProps {
  proposal: ChatProposal
  timezone: string
  busy: boolean
  error: string | null
  onApply: (keys: string[]) => void
  onDismiss: () => void
  onAskAgain: () => void
}

function RowChanges({ row, timezone }: { row: ProposalRow; timezone: string }) {
  const format = (iso: string) => formatDateTimeInTimeZone(iso, timezone)
  return (
    <>
      {row.changes.map((change) => (
        <p key={change.field} className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground/80">{fieldLabel(change.field)}</span>
          {row.kind === "create" ? (
            <span>{formatChangeValue(change.field, change.after, format)}</span>
          ) : (
            <>
              <span>{formatChangeValue(change.field, change.before, format)}</span>
              <ArrowRight className="h-3 w-3" aria-label="to" />
              <span className="text-foreground">{formatChangeValue(change.field, change.after, format)}</span>
            </>
          )}
        </p>
      ))}
    </>
  )
}

function RowView({
  row,
  nested,
  timezone,
  selectable,
  checked,
  onToggle,
}: {
  row: ProposalRow
  nested: ProposalRow[]
  timezone: string
  selectable: boolean
  checked: (key: string) => boolean
  onToggle: (key: string) => void
}) {
  const destructive = row.kind === "delete" && row.available
  return (
    <li className="py-1.5">
      <div className="flex items-start gap-2.5">
        {selectable ? (
          <Checkbox
            className="mt-1"
            checked={row.available && checked(row.key)}
            disabled={!row.available}
            onCheckedChange={() => onToggle(row.key)}
            aria-label={`Include ${row.title}`}
          />
        ) : null}
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className={cn("flex flex-wrap items-center gap-x-2 text-sm", !row.available && "text-muted-foreground italic")}>
            {destructive ? <Trash2 className="h-3.5 w-3.5 text-destructive" aria-hidden="true" /> : null}
            <span className={cn("break-words font-medium", destructive && "text-destructive")}>{row.title}</span>
            {row.available && row.kind === "create" ? <span className="text-xs text-muted-foreground">New</span> : null}
            {destructive ? <span className="text-xs font-medium text-destructive">Move to Trash</span> : null}
            {row.available && row.project_name ? <span className="text-xs text-muted-foreground">{row.project_name}</span> : null}
          </p>
          <RowChanges row={row} timezone={timezone} />
          {row.warning ? (
            <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
              <span>{row.warning}</span>
            </p>
          ) : null}
        </div>
      </div>
      {nested.length ? (
        <ul className="ml-6 mt-1 space-y-0.5 border-l pl-3">
          {nested.map((child) => (
            <RowView key={child.key} row={child} nested={[]} timezone={timezone} selectable={selectable} checked={checked} onToggle={onToggle} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

function Rows({
  proposal,
  timezone,
  selectable,
  selected,
  onToggle,
}: {
  proposal: ChatProposal
  timezone: string
  selectable: boolean
  selected: Set<string>
  onToggle: (key: string) => void
}) {
  const keys = new Set(proposal.rows.map((row) => row.key))
  const roots = proposal.rows.filter((row) => !row.parent_key || !keys.has(row.parent_key))
  return (
    <>
      {proposal.new_project ? (
        <p className="text-sm">
          <span className="text-muted-foreground">New project </span>
          <span className="font-medium">{proposal.new_project.name}</span>
        </p>
      ) : null}
      <ul className="divide-y">
        {roots.map((row) => (
          <RowView
            key={row.key}
            row={row}
            nested={proposal.rows.filter((child) => child.parent_key === row.key)}
            timezone={timezone}
            selectable={selectable}
            checked={(key) => selected.has(key)}
            onToggle={onToggle}
          />
        ))}
      </ul>
    </>
  )
}

function Receipt({ proposal }: { proposal: ChatProposal }) {
  const result = proposal.result
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">Applied</p>
      <ul className="space-y-1 text-sm">
        {result?.project_id && proposal.new_project ? (
          <li>
            Project{" "}
            <Link href={`/projects/${result.project_id}`} className="font-medium text-primary underline underline-offset-2">
              {proposal.new_project.name}
            </Link>
          </li>
        ) : null}
        {result?.tasks.map((task) => (
          <li key={task.key}>
            {task.deleted ? (
              <>
                <span>{task.content}</span>{" "}
                <Link href="/settings/trash" className="text-primary underline underline-offset-2">
                  moved to Trash
                </Link>
              </>
            ) : (
              <Link href={`/tasks/${task.id}`} className="font-medium text-primary underline underline-offset-2">
                {task.content}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ProposalCard({ proposal, timezone, busy, error, onApply, onDismiss, onAskAgain }: ProposalCardProps) {
  const [selected, setSelected] = useState(() => defaultSelection(proposal.rows))
  const noop = () => {}

  if (proposal.status === "superseded" || proposal.status === "dismissed") {
    return (
      <details className="rounded-lg border bg-muted/30 px-3 py-2 text-muted-foreground" data-proposal-status={proposal.status}>
        <summary className="cursor-pointer text-xs">
          {proposal.status === "superseded" ? "Replaced by a newer proposal" : "Dismissed"}: {proposal.summary}
        </summary>
        <div className="mt-2 opacity-75">
          <Rows proposal={proposal} timezone={timezone} selectable={false} selected={selected} onToggle={noop} />
        </div>
      </details>
    )
  }

  if (proposal.status === "applied") {
    return (
      <div className="rounded-lg border bg-card p-3" data-proposal-status="applied">
        <Receipt proposal={proposal} />
      </div>
    )
  }

  if (proposal.status === "needs_review") {
    return (
      <div className="space-y-3 rounded-lg border border-amber-500/40 bg-card p-3" data-proposal-status="needs_review">
        <p className="text-sm font-medium">{proposal.summary}</p>
        <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">
          {proposal.error || "Something changed since this proposal was made."}
        </p>
        <Rows proposal={proposal} timezone={timezone} selectable={false} selected={selected} onToggle={noop} />
        <Button type="button" variant="outline" size="sm" onClick={onAskAgain}>
          Ask again
        </Button>
      </div>
    )
  }

  const keys = selectedKeys(proposal.rows, selected)
  return (
    <div className="space-y-3 rounded-lg border bg-card p-3" data-proposal-status="pending">
      <p className="text-sm font-medium">{proposal.summary}</p>
      <Rows
        proposal={proposal}
        timezone={timezone}
        selectable
        selected={selected}
        onToggle={(key) => setSelected((current) => toggleRow(proposal.rows, current, key))}
      />
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy || keys.length === 0} onClick={() => onApply(keys)}>
          {applyLabel(proposal, selected)}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </div>
  )
}
