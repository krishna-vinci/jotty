export function formatRepeatRule(repeatAfter: number | null | undefined): string | null {
  if (!repeatAfter) {
    return null
  }

  const units = [
    { label: "year", seconds: 365 * 24 * 60 * 60 },
    { label: "month", seconds: 30 * 24 * 60 * 60 },
    { label: "week", seconds: 7 * 24 * 60 * 60 },
    { label: "day", seconds: 24 * 60 * 60 },
  ]

  for (const unit of units) {
    if (repeatAfter % unit.seconds === 0) {
      const count = repeatAfter / unit.seconds
      if (count >= 1) {
        return count === 1 ? `every ${unit.label}` : `every ${count} ${unit.label}s`
      }
    }
  }

  return `every ${repeatAfter} seconds`
}

export function toDateTimeLocal(value: string | null | undefined): string {
  if (!value) {
    return ""
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return ""
  }

  const offsetDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return offsetDate.toISOString().slice(0, 16)
}

export function fromDateTimeLocal(value: string): string | null {
  if (!value) {
    return null
  }

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return null
  }

  return date.toISOString()
}
