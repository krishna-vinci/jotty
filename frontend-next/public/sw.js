self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()))
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()))

function sameOriginUrl(value) {
  try {
    const target = new URL(typeof value === "string" ? value : "/overview", self.location.origin)
    if (target.origin === self.location.origin && (target.protocol === "https:" || target.protocol === "http:")) return target.href
  } catch {
    // Malformed notification links fall back to the authenticated app.
  }
  return new URL("/overview", self.location.origin).href
}

self.addEventListener("push", (event) => {
  let payload = {}
  try {
    payload = event.data?.json() || {}
  } catch {
    payload = { body: event.data?.text() || "You have a Jotty reminder." }
  }
  const title = typeof payload.title === "string" ? payload.title.slice(0, 120) : "Jotty reminder"
  const body = typeof payload.body === "string" ? payload.body.slice(0, 500) : "Open Jotty to view your reminder."
  const tag = typeof payload.tag === "string" ? payload.tag.slice(0, 128) : "jotty-reminder"
  event.waitUntil((async () => {
    // iOS can leave older same-tag notifications visible after replacement.
    try {
      const subscription = await self.registration.pushManager.getSubscription()
      if (subscription && new URL(subscription.endpoint).hostname.endsWith("push.apple.com")) {
        const existing = await self.registration.getNotifications({ tag })
        for (const notification of existing) if (notification.tag === tag) notification.close()
      }
    } catch {
      // Failure to inspect older notifications must not discard the new one.
    }
    await self.registration.showNotification(title, {
      body,
      tag,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      data: { url: sameOriginUrl(payload.url) },
    })
  })())
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const target = sameOriginUrl(event.notification.data?.url)
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
    const exact = windows.find((client) => client.url === target && "focus" in client)
    if (exact) return exact.focus()
    const existing = windows.find((client) => {
      try { return new URL(client.url).origin === self.location.origin && "focus" in client && "navigate" in client } catch { return false }
    })
    if (existing) {
      try {
        const navigated = await existing.navigate(target)
        if (navigated) return navigated.focus()
      } catch {
        // A closed tab or navigation failure can be recovered by opening a tab.
      }
    }
    return self.clients.openWindow(target)
  })())
})
