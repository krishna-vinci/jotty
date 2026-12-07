"use client"

import { useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Archive, ArchiveRestore, Copy, MessageSquare, MoreHorizontal, Palette, Pencil, Star, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { ApiError } from "@/lib/api-errors"
import {
  ARCHIVE_FIRST_MESSAGE,
  deleteProject,
  duplicateProject,
  isInboxProject,
  patchProject,
  type ProjectPatch,
} from "@/lib/project-api"
import { toastWithUndo } from "@/lib/undo"
import { cn } from "@/lib/utils"
import type { Project } from "@/lib/types"

export const PROJECT_COLORS = [
  "#ef4444",
  "#f97316",
  "#f59e0b",
  "#22c55e",
  "#14b8a6",
  "#0ea5e9",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#64748b",
]

type DialogKind = "rename" | "color" | "delete" | null

interface ProjectMenuProps {
  project: Project
  onUpdated?: (project: Project) => void
  onDeleted?: (project: Project, trashedTasks: number) => void
  /** When provided, Rename calls this instead of opening the rename dialog (inline rename). */
  onRename?: () => void
  trigger?: React.ReactElement
  triggerClassName?: string
  align?: "start" | "center" | "end"
}

export function ProjectMenu({
  project,
  onUpdated,
  onDeleted,
  onRename,
  trigger,
  triggerClassName,
  align = "end",
}: ProjectMenuProps) {
  const router = useRouter()
  const [dialog, setDialog] = useState<DialogKind>(null)
  const [pending, setPending] = useState(false)
  const [name, setName] = useState(project.name)
  const [confirmName, setConfirmName] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [needsArchive, setNeedsArchive] = useState(false)
  // Inline rename starts only after the menu has fully closed, so its focus restore cannot blur the new input.
  const renameAfterClose = useRef(false)

  const inbox = isInboxProject(project)
  const archived = !!project.archived_at

  const closeDialog = () => {
    setDialog(null)
    setError(null)
    setNeedsArchive(false)
    setConfirmName("")
  }

  const applyPatch = async (patch: ProjectPatch): Promise<Project | null> => {
    setPending(true)
    try {
      const updated = await patchProject(project.id, patch)
      onUpdated?.(updated)
      return updated
    } catch (patchError) {
      toast.error(patchError instanceof Error ? patchError.message : "Could not update the project")
      return null
    } finally {
      setPending(false)
    }
  }

  const toggleFavorite = () => void applyPatch({ is_favorite: !project.is_favorite })

  const toggleArchive = async () => {
    const nextArchived = !archived
    const updated = await applyPatch({ archived: nextArchived })
    if (!updated) return
    toastWithUndo(nextArchived ? "Project archived" : "Project restored", async () => {
      const reverted = await patchProject(project.id, { archived: !nextArchived })
      onUpdated?.(reverted)
    })
  }

  const duplicate = async () => {
    setPending(true)
    try {
      const copy = await duplicateProject(project.id)
      toast.success(`Created ${copy.name}`)
      router.push(`/projects/${copy.id}`)
    } catch (duplicateError) {
      toast.error(duplicateError instanceof Error ? duplicateError.message : "Could not duplicate the project")
    } finally {
      setPending(false)
    }
  }

  const submitRename = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed || trimmed === project.name) {
      closeDialog()
      return
    }
    setPending(true)
    setError(null)
    try {
      const updated = await patchProject(project.id, { name: trimmed })
      onUpdated?.(updated)
      closeDialog()
    } catch (renameError) {
      setError(renameError instanceof Error ? renameError.message : "Could not rename the project")
    } finally {
      setPending(false)
    }
  }

  const pickColor = async (color: string | null) => {
    const updated = await applyPatch({ color })
    if (updated) closeDialog()
  }

  const submitDelete = async (event: React.FormEvent) => {
    event.preventDefault()
    if (confirmName !== project.name) return
    setPending(true)
    setError(null)
    setNeedsArchive(false)
    try {
      const result = await deleteProject(project.id)
      closeDialog()
      toast.success(`Moved ${result.trashed_tasks} ${result.trashed_tasks === 1 ? "task" : "tasks"} to trash`)
      if (onDeleted) onDeleted(project, result.trashed_tasks)
      else router.push("/overview")
    } catch (deleteError) {
      if (deleteError instanceof ApiError && deleteError.status === 409 && deleteError.message.startsWith("Archive")) {
        setNeedsArchive(true)
        setError(deleteError.message || ARCHIVE_FIRST_MESSAGE)
      } else {
        setError(deleteError instanceof Error ? deleteError.message : "Could not delete the project")
      }
    } finally {
      setPending(false)
    }
  }

  const archiveInstead = async () => {
    const updated = await applyPatch({ archived: true })
    if (updated) {
      closeDialog()
      toast.success("Project archived")
    }
  }

  const triggerElement =
    trigger ?? (
      <Button type="button" variant="ghost" size="icon" className={cn("h-8 w-8 text-muted-foreground", triggerClassName)} />
    )

  return (
    <>
      <DropdownMenu
        onOpenChangeComplete={(open) => {
          if (!open && renameAfterClose.current) {
            renameAfterClose.current = false
            onRename?.()
          }
        }}
      >
        <DropdownMenuTrigger render={triggerElement} aria-label="Project actions">
          <MoreHorizontal className="h-4 w-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align} className="w-52" finalFocus={() => !renameAfterClose.current}>
          <DropdownMenuItem
            disabled={pending}
            onClick={() => {
              if (onRename) renameAfterClose.current = true
              else {
                setName(project.name)
                setDialog("rename")
              }
            }}
          >
            <Pencil /> Rename
          </DropdownMenuItem>
          {archived ? null : (
            <DropdownMenuItem onClick={() => router.push(`/chat?project=${project.id}`)}>
              <MessageSquare /> Ask about this project
            </DropdownMenuItem>
          )}
          <DropdownMenuItem disabled={pending} onClick={() => setDialog("color")}>
            <Palette /> Color
          </DropdownMenuItem>
          <DropdownMenuItem disabled={pending} onClick={toggleFavorite}>
            <Star /> {project.is_favorite ? "Unfavorite" : "Favorite"}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={pending} onClick={() => void duplicate()}>
            <Copy /> Duplicate
          </DropdownMenuItem>
          {inbox ? null : (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={pending} onClick={() => void toggleArchive()}>
                {archived ? <ArchiveRestore /> : <Archive />} {archived ? "Unarchive" : "Archive"}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" disabled={pending} onClick={() => setDialog("delete")}>
                <Trash2 /> Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={dialog === "rename"} onOpenChange={(open) => (open ? undefined : closeDialog())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename project</DialogTitle>
          </DialogHeader>
          <form onSubmit={(event) => void submitRename(event)} className="space-y-4">
            <Input value={name} onChange={(event) => setName(event.target.value)} aria-label="Project name" autoFocus />
            {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeDialog}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending || !name.trim()}>
                {pending ? "Saving..." : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "color"} onOpenChange={(open) => (open ? undefined : closeDialog())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Project color</DialogTitle>
            <DialogDescription>Pick a color to mark {project.name} in the sidebar.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-5 gap-2" role="group" aria-label="Color presets">
            {PROJECT_COLORS.map((color) => {
              const active = project.color?.toLowerCase() === color
              return (
                <button
                  key={color}
                  type="button"
                  disabled={pending}
                  aria-label={`Color ${color}`}
                  aria-pressed={active}
                  onClick={() => void pickColor(color)}
                  style={{ backgroundColor: color }}
                  className={cn(
                    "h-9 w-full rounded-md outline-none ring-offset-2 ring-offset-background transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                    active && "ring-2 ring-foreground"
                  )}
                />
              )
            })}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending || !project.color} onClick={() => void pickColor(null)}>
              None
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "delete"} onOpenChange={(open) => (open ? undefined : closeDialog())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete project</DialogTitle>
            <DialogDescription>
              All tasks in {project.name} move to the trash. Type the project name to confirm.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void submitDelete(event)} className="space-y-4">
            <Input
              value={confirmName}
              onChange={(event) => setConfirmName(event.target.value)}
              placeholder={project.name}
              aria-label="Type the project name to confirm"
              autoComplete="off"
            />
            {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeDialog}>
                Cancel
              </Button>
              {needsArchive ? (
                <Button type="button" disabled={pending} onClick={() => void archiveInstead()}>
                  Archive instead
                </Button>
              ) : null}
              <Button type="submit" variant="destructive" disabled={pending || confirmName !== project.name}>
                {pending ? "Deleting..." : "Delete project"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
