import type { CSSProperties } from "react"

import type { Label } from "@/lib/types"
import { cn } from "@/lib/utils"

function getReadableTextColor(hexColor: string) {
  const value = hexColor.replace("#", "")
  const r = Number.parseInt(value.slice(0, 2), 16)
  const g = Number.parseInt(value.slice(2, 4), 16)
  const b = Number.parseInt(value.slice(4, 6), 16)
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return luminance > 0.65 ? "#111827" : "#ffffff"
}

export function getLabelBadgeStyle(label: Label): CSSProperties | undefined {
  if (!label.hex_color) {
    return undefined
  }

  return {
    backgroundColor: label.hex_color,
    borderColor: label.hex_color,
    color: getReadableTextColor(label.hex_color),
  }
}

export function LabelBadge({ label, className }: { label: Label; className?: string }) {
  return (
    <span
      className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium", className)}
      style={getLabelBadgeStyle(label)}
    >
      {label.title}
    </span>
  )
}
