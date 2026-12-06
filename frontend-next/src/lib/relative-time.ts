const UNITS: { unit: Intl.RelativeTimeFormatUnit; ms: number }[] = [
  { unit: "year", ms: 365 * 24 * 60 * 60 * 1000 },
  { unit: "month", ms: 30 * 24 * 60 * 60 * 1000 },
  { unit: "day", ms: 24 * 60 * 60 * 1000 },
  { unit: "hour", ms: 60 * 60 * 1000 },
  { unit: "minute", ms: 60 * 1000 },
]

const DAY_MS = 24 * 60 * 60 * 1000

export const TRASH_RETENTION_DAYS = 30

export function parseServerDate(value: string) {
  return new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`)
}

export function formatRelativeTime(value: string, now: Date = new Date()) {
  const date = parseServerDate(value)
  if (Number.isNaN(date.getTime())) return ""
  const diff = date.getTime() - now.getTime()
  const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" })
  for (const { unit, ms } of UNITS) {
    if (Math.abs(diff) >= ms) {
      return formatter.format(Math.round(diff / ms), unit)
    }
  }
  return "just now"
}

export function daysUntilPurge(deletedAt: string, now: Date = new Date()) {
  const date = parseServerDate(deletedAt)
  if (Number.isNaN(date.getTime())) return TRASH_RETENTION_DAYS
  const ageDays = Math.floor((now.getTime() - date.getTime()) / DAY_MS)
  return Math.max(0, TRASH_RETENTION_DAYS - ageDays)
}
