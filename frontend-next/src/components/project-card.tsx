"use client"

import { cn } from "@/lib/utils"
import { Card, CardContent } from "@/components/ui/card"
import { Star } from "lucide-react"
import Link from "next/link"

interface ProjectCardProps {
  id: number | string;
  name: string
  isFavorite: boolean
  isActive: boolean
  onToggleFavorite?: (id: number, fav: boolean) => void
}

export function ProjectCard({
  id,
  name,
  isFavorite,
  onToggleFavorite,
}: ProjectCardProps) {
  return (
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
          <span className="font-semibold text-sm text-foreground">{name}</span>
        </CardContent>
      </Card>
    </Link>
  )
}
