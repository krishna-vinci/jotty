"use client"

import { createContext, useContext, useMemo, useState } from "react"

interface UserPreferencesValue {
  timezone: string
  setTimezone: (timezone: string) => void
}

const UserPreferencesContext = createContext<UserPreferencesValue | null>(null)

export function UserPreferencesProvider({
  initialTimezone,
  children,
}: {
  initialTimezone: string
  children: React.ReactNode
}) {
  const [timezone, setTimezone] = useState(initialTimezone)
  const value = useMemo(() => ({ timezone, setTimezone }), [timezone])

  return <UserPreferencesContext.Provider value={value}>{children}</UserPreferencesContext.Provider>
}

export function useUserPreferences() {
  const context = useContext(UserPreferencesContext)
  if (!context) {
    return { timezone: "UTC", setTimezone: () => {} }
  }
  return context
}
