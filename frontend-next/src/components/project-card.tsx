"use client"

import { cn } from "@/lib/utils"
import { Card, CardContent } from "@/components/ui/card"
import { Star } from "lucide-react"
import Link from "next/link"
import { ProjectMenu } from "@/components/project-menu"
import type { Project } from "@/lib/types"

interface ProjectCardProps {
  id: number | string;
  name: string
  isFavorite: boolean
  isActive: boolean
  onToggleFavorite?: (id: number, fav: boolean) => void
  project?: Project
  onProjectUpdated?: (project: Project) => void
  onProjectDeleted?: (project: Project) => void
}

export function ProjectCard({
  id,
  name,
  isFavorite,
  onToggleFavorite,
  project,
  onProjectUpdated,
  onProjectDeleted,
}: ProjectCardProps) {
  return (
    <div className={cn("group/project-card relative", project?.archived_at && "opacity-60")}>
    <Link href={`/projects/${id}`} className="block">
      <Card
        className={cn(
          "group h-32 rounded-lg border transition-all duration-150 relative",
          "hover:shadow-md hover:border-primary/60 hover:-translate-y-1"
        )}
      >
        <CardContent className="p-4 flex flex-col justify-between h-full">
          <div className="flex justify-end">
            {onToggleFavorite && (
                 <button
                 type="button"
                 onClick={(e) => {
                   e.preventDefault()
                   e.stopPropagation()
                   if (typeof id === 'number') {
                     onToggleFavorite(id, !isFavorite)
                   }
                 }}
                 aria-label="Toggle favorite"
                  className={cn(
                    "shrink-0 flex items-center p-1 border-none bg-transparent cursor-pointer transition-all duration-150 rounded-full hover:bg-accent",
                    isFavorite
                      ? "text-amber-500 opacity-100"
                      : "text-muted-foreground/70 opacity-60 hover:opacity-100"
                  )}
                >
                 <Star size={16} fill={isFavorite ? "currentColor" : "none"} strokeWidth={1.8} />
               </button>
            )}
          </div>
          <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground">
            {project?.color ? (
              <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
            ) : null}
            <span className="truncate">{name}</span>
          </span>
        </CardContent>
      </Card>
    </Link>
    {project ? (
      <div className="absolute left-3 top-3">
        <ProjectMenu
          project={project}
          align="start"
          onUpdated={onProjectUpdated}
          onDeleted={onProjectDeleted ? (deleted) => onProjectDeleted(deleted) : undefined}
          triggerClassName="h-7 w-7 opacity-100 md:opacity-0 md:group-hover/project-card:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100"
        />
      </div>
    ) : null}
    </div>
  )
}
