"use client"

import { useCallback, useEffect } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"

import type { ProjectViewId } from "./types"

export const PROJECT_VIEWS: ProjectViewId[] = ["list", "table", "gantt", "kanban"]

export function isProjectView(value: string | null | undefined): value is ProjectViewId {
  return !!value && (PROJECT_VIEWS as string[]).includes(value)
}

function storageKey(projectId: number) {
  return `jotty:project-view:${projectId}`
}

function readStored(projectId: number): ProjectViewId | null {
  try {
    const value = window.localStorage.getItem(storageKey(projectId))
    return isProjectView(value) ? value : null
  } catch {
    return null
  }
}

function writeStored(projectId: number, view: ProjectViewId) {
  try {
    window.localStorage.setItem(storageKey(projectId), view)
  } catch {
    // storage unavailable
  }
}

export function useProjectView(projectId: number) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const param = searchParams.get("view")

  const replaceView = useCallback(
    (next: ProjectViewId) => {
      const params = new URLSearchParams(searchParams.toString())
      params.set("view", next)
      router.replace(`${pathname}?${params.toString()}`, { scroll: false })
    },
    [pathname, router, searchParams]
  )

  useEffect(() => {
    if (isProjectView(param)) {
      writeStored(projectId, param)
      return
    }
    const saved = readStored(projectId)
    if (saved) {
      replaceView(saved)
    }
  }, [param, projectId, replaceView])

  const view: ProjectViewId = isProjectView(param) ? param : "list"

  const setView = useCallback(
    (next: ProjectViewId) => {
      writeStored(projectId, next)
      replaceView(next)
    },
    [projectId, replaceView]
  )

  return { view, setView }
}
