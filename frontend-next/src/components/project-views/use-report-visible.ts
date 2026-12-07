"use client"

import { useEffect } from "react"

import type { SelectionProps } from "./types"

/** Tells the selection owner which task ids are displayed; runs only when the set changes. */
export function useReportVisible(selection: SelectionProps | undefined, ids: number[]) {
  const onVisibleChange = selection?.onVisibleChange
  const key = ids.join(",")
  useEffect(() => {
    onVisibleChange?.(key ? key.split(",").map(Number) : [])
  }, [onVisibleChange, key])
}
