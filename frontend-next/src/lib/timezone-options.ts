const TIMEZONE_ALIASES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  GMT: "UTC",
  UTC: "UTC",
  "Etc/UTC": "UTC",
  "US/Central": "America/Chicago",
  "US/Eastern": "America/New_York",
  "US/Mountain": "America/Denver",
  "US/Pacific": "America/Los_Angeles",
}

const FALLBACK_TIMEZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
]

export function normalizeTimezoneName(value: string | null | undefined) {
  const zone = value?.trim()
  if (!zone) {
    return "UTC"
  }

  return TIMEZONE_ALIASES[zone] ?? zone
}

export function getBrowserTimezone() {
  if (typeof Intl === "undefined") {
    return "UTC"
  }

  return normalizeTimezoneName(Intl.DateTimeFormat().resolvedOptions().timeZone)
}

export function getTimezoneOptions(preferredTimezones: Array<string | null | undefined> = []) {
  const intlTimezones =
    typeof Intl !== "undefined" && "supportedValuesOf" in Intl
      ? Intl.supportedValuesOf("timeZone")
      : FALLBACK_TIMEZONES

  return Array.from(
    new Set(["UTC", ...preferredTimezones.map(normalizeTimezoneName), ...intlTimezones.map(normalizeTimezoneName)]),
  )
}
