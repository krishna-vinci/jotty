import { reconcileQueueUser } from "@/lib/offline-queue"

export function registerServiceWorker(): void {
  if (process.env.NODE_ENV !== "production") return
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
      // Offline support is an enhancement; registration failure must not affect the app.
    })
  } catch {
    // Same as above for browsers that throw synchronously.
  }
}

async function hashUser(username: string): Promise<string | null> {
  try {
    if (typeof crypto === "undefined" || !crypto.subtle) return null
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(username))
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
  } catch {
    return null
  }
}

// Tells the worker which account owns cached data and drops a previous account's queue.
export async function syncServiceWorkerUser(username: string): Promise<void> {
  try {
    const userKey = await hashUser(username)
    if (!userKey) return
    await reconcileQueueUser(userKey)
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return
    const registration = await navigator.serviceWorker.ready
    registration.active?.postMessage({ type: "jotty:set-user", userKey })
  } catch {
    // Without a user key the worker stays network-only, which is safe.
  }
}
