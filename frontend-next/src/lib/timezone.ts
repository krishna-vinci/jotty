const timeZoneFormatters = new Map<string, Intl.DateTimeFormat>()

function parseUtcLikeDate(value: string) {
  return new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`)
}

function getFormatter(timeZone: string) {
  const key = timeZone || "UTC"
  const cached = timeZoneFormatters.get(key)
  if (cached) {
    return cached
  }

  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: key,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })

  timeZoneFormatters.set(key, formatter)
  return formatter
}

export function getTimeZoneParts(date: Date, timeZone: string) {
  const parts = getFormatter(timeZone).formatToParts(date)
  const lookup = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]))

  return {
    year: Number(lookup.year),
    month: Number(lookup.month),
    day: Number(lookup.day),
    hour: Number(lookup.hour),
    minute: Number(lookup.minute),
    second: Number(lookup.second),
  }
}

function getTimeZoneOffsetMs(date: Date, timeZone: string) {
  const parts = getTimeZoneParts(date, timeZone)
  const utcFromParts = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  return utcFromParts - date.getTime()
}

export function zonedPartsToUtcDate(
  parts: { year: number; month: number; day: number; hour?: number; minute?: number; second?: number },
  timeZone: string,
) {
  const guess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0)
  let result = guess - getTimeZoneOffsetMs(new Date(guess), timeZone)
  const adjusted = guess - getTimeZoneOffsetMs(new Date(result), timeZone)
  if (adjusted !== result) {
    result = adjusted
  }
  return new Date(result)
}

export function makeReferenceDateForTimeZone(timeZone: string) {
  const now = getTimeZoneParts(new Date(), timeZone)
  return new Date(now.year, now.month - 1, now.day, now.hour, now.minute, now.second)
}

export function formatDateInTimeZone(value: string | null | undefined, timeZone: string) {
  if (!value) {
    return null
  }
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(parseUtcLikeDate(value))
}

export function formatDateTimeInTimeZone(value: string | null | undefined, timeZone: string) {
  if (!value) {
    return null
  }
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(parseUtcLikeDate(value))
}

export function getDateKeyInTimeZone(value: string | null | undefined, timeZone: string) {
  if (!value) {
    return null
  }
  const parts = getTimeZoneParts(parseUtcLikeDate(value), timeZone)
  const pad = (num: number) => String(num).padStart(2, "0")
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`
}

export function getTodayDateKey(timeZone: string) {
  const now = new Date()
  const parts = getTimeZoneParts(now, timeZone)
  const pad = (num: number) => String(num).padStart(2, "0")
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`
}

export function formatDateKeyLabel(dateKey: string, timeZone: string) {
  const [year, month, day] = dateKey.split("-").map(Number)
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(zonedPartsToUtcDate({ year, month, day }, timeZone))
}

export function toDateTimeLocal(value: string | null | undefined, timeZone: string) {
  if (!value) {
    return ""
  }
  const parts = getTimeZoneParts(parseUtcLikeDate(value), timeZone)
  const pad = (num: number) => String(num).padStart(2, "0")
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`
}

export function fromDateTimeLocal(value: string, timeZone: string) {
  if (!value) {
    return null
  }

  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/)
  if (!match) {
    return null
  }

  const [, year, month, day, hour, minute] = match
  return zonedPartsToUtcDate(
    {
      year: Number(year),
      month: Number(month),
      day: Number(day),
      hour: Number(hour),
      minute: Number(minute),
      second: 0,
    },
    timeZone,
  ).toISOString()
}
