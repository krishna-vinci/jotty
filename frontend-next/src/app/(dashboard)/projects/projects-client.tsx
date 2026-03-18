"use client"

import { useState } from "react"
import { Filter, Plus } from "lucide-react"

import { ProjectCard } from "@/components/project-card"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { fetchApiClient } from "@/lib/api-client"
import type { Project } from "@/lib/types"

interface ProjectsClientProps {
  initialProjects: Project[]
}

export function ProjectsClient({ initialProjects }: ProjectsClientProps) {
  const [projects, setProjects] = useState(initialProjects)
  const [showArchived, setShowArchived] = useState(false)
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const visibleProjects = showArchived ? projects : projects

  const createProject = async (event: React.FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError(null)

    try {
      const response = await fetchApiClient("/v1/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, description, is_persistent: false, is_favorite: false }),
      })

      if (!response.ok) {
        throw new Error(await response.text())
      }

      const project = (await response.json()) as Project
      setProjects((current) => [...current, project].sort((a, b) => a.name.localeCompare(b.name)))
      setName("")
      setDescription("")
      setIsCreateOpen(false)
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create project")
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="space-y-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Checkbox id="showArchived" checked={showArchived} onCheckedChange={(checked) => setShowArchived(Boolean(checked))} />
            <label htmlFor="showArchived" className="cursor-pointer text-sm font-medium leading-none text-foreground">
              Show Archived
            </label>
          </div>

          <div className="flex items-center gap-3">
            <Button variant="outline" className="gap-2" disabled>
              <Filter className="h-4 w-4" />
              New Saved Filter
            </Button>
            <Button className="gap-2 bg-blue-600 text-white hover:bg-blue-700" onClick={() => setIsCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              New Project
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {visibleProjects.map((project) => (
            <ProjectCard key={project.id} id={project.id} name={project.name} isFavorite={project.is_favorite} isActive={false} />
          ))}
          {visibleProjects.length === 0 ? (
            <div className="col-span-full rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
              No projects yet. Create your first project to get started.
            </div>
          ) : null}
        </div>
      </div>

      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Project</DialogTitle>
            <DialogDescription>Add a new project for organizing tasks, AI drafts, and recordings.</DialogDescription>
          </DialogHeader>

          <form onSubmit={(event) => void createProject(event)} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="project-name" className="text-sm font-medium">Project name</label>
              <Input id="project-name" value={name} onChange={(event) => setName(event.target.value)} required />
            </div>

            <div className="space-y-2">
              <label htmlFor="project-description" className="text-sm font-medium">Description</label>
              <Input id="project-description" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Optional" />
            </div>

            {error ? <div className="rounded-md border border-destructive/20 bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</div> : null}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !name.trim()}>
                {saving ? "Creating..." : "Create Project"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
