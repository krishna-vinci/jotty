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

// ---- Offline app shell and data caching ----
const SHELL_CACHE = "jotty-shell-v1"
const META_CACHE = "jotty-meta"
const META_KEY = "/__jotty_user_key"
const DATA_PREFIX = "jotty-data-v1-"
const PAGES_PREFIX = "jotty-pages-v1-"
const OFFLINE_URL = "/offline.html"
const DATA_TIMEOUT_MS = 4000
const DATA_PATHS = ["/api/v1/tasks", "/api/v1/projects", "/api/v1/labels", "/api/v1/filters"]
const USER_KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/

let currentUserKey = null
let userKeyLoaded = false

async function getUserKey() {
  if (userKeyLoaded) return currentUserKey
  try {
    const cache = await caches.open(META_CACHE)
    const hit = await cache.match(META_KEY)
    currentUserKey = hit ? await hit.text() : null
  } catch {
    currentUserKey = null
  }
  userKeyLoaded = true
  return currentUserKey
}

async function storeUserKey(key) {
  currentUserKey = key
  userKeyLoaded = true
  try {
    const cache = await caches.open(META_CACHE)
    if (key) await cache.put(META_KEY, new Response(key))
    else await cache.delete(META_KEY)
  } catch {
    // The in-memory key still isolates this worker lifetime.
  }
}

async function deleteUserCaches(exceptKey) {
  const names = await caches.keys()
  await Promise.all(names.filter((name) => {
    const scoped = name.startsWith(DATA_PREFIX) || name.startsWith(PAGES_PREFIX)
    return scoped && (!exceptKey || !name.endsWith(`-${exceptKey}`))
  }).map((name) => caches.delete(name)))
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(SHELL_CACHE)
      await cache.add(new Request(OFFLINE_URL, { cache: "reload" }))
    } catch {
      // A failed precache must not block installation of push handling.
    }
  })())
})

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    try {
      const names = await caches.keys()
      await Promise.all(names.filter((name) => name.startsWith("jotty-")
        && name !== SHELL_CACHE && name !== META_CACHE
        && !name.startsWith(DATA_PREFIX) && !name.startsWith(PAGES_PREFIX)).map((name) => caches.delete(name)))
      // Unkeyed legacy caches from earlier builds could hold another account's data.
      await caches.delete("jotty-data-v1")
    } catch {
      // Stale caches are harmless; the next activation retries.
    }
  })())
})

// Chat is online only: its pages and data are never cached.
function isChatPath(url) {
  return url.pathname === "/chat" || url.pathname.startsWith("/chat/") || url.pathname.startsWith("/api/v1/chat")
}

function isStaticAsset(url) {
  return url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || url.pathname === "/manifest.webmanifest"
}

function isDataRoute(url) {
  if (url.pathname.startsWith("/api/v1/auth/")) return false
  return DATA_PATHS.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))
}

async function cacheStatic(request) {
  const cache = await caches.open(SHELL_CACHE)
  const hit = await cache.match(request)
  if (hit) return hit
  const response = await fetch(request)
  if (response.status === 200) {
    try { await cache.put(request, response.clone()) } catch { /* quota */ }
  }
  return response
}

async function offlineFallback() {
  const cache = await caches.open(SHELL_CACHE)
  return (await cache.match(OFFLINE_URL)) || Response.error()
}

async function navigate(request) {
  const key = await getUserKey()
  if (!key) {
    try { return await fetch(request) } catch { return offlineFallback() }
  }
  const cache = await caches.open(`${PAGES_PREFIX}${key}`)
  try {
    const response = await fetch(request)
    if (response.status === 200 && !response.redirected) {
      try { await cache.put(request.url, response.clone()) } catch { /* quota */ }
    }
    return response
  } catch {
    return (await cache.match(request.url)) || offlineFallback()
  }
}

async function networkFirstData(request) {
  const key = await getUserKey()
  if (!key) return fetch(request)
  const cache = await caches.open(`${DATA_PREFIX}${key}`)
  const network = fetch(request).then(async (response) => {
    if (response.status === 200) {
      try { await cache.put(request.url, response.clone()) } catch { /* quota */ }
    }
    return response
  })
  network.catch(() => {})
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), DATA_TIMEOUT_MS))
  try {
    const first = await Promise.race([network, timeout])
    if (first) return first
    const cached = await cache.match(request.url, { ignoreVary: true })
    return cached || (await network)
  } catch {
    const cached = await cache.match(request.url, { ignoreVary: true })
    return cached || new Response(JSON.stringify({ detail: "You are offline" }), { status: 503, headers: { "Content-Type": "application/json" } })
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (isChatPath(url)) {
    if (request.mode === "navigate") event.respondWith(fetch(request).catch(() => offlineFallback()))
    return
  }
  if (request.mode === "navigate") {
    event.respondWith(navigate(request))
  } else if (isStaticAsset(url)) {
    event.respondWith(cacheStatic(request))
  } else if (isDataRoute(url)) {
    event.respondWith(networkFirstData(request))
  }
})

self.addEventListener("message", (event) => {
  const type = event.data?.type
  if (type === "jotty:set-user") {
    const key = event.data.userKey
    if (typeof key !== "string" || !USER_KEY_PATTERN.test(key)) return
    event.waitUntil((async () => {
      try {
        if ((await getUserKey()) === key) return
        await deleteUserCaches(key)
        await storeUserKey(key)
      } catch {
        // Without a stored key the worker stays network-only.
      }
    })())
  } else if (type === "jotty:clear-data") {
    event.waitUntil((async () => {
      try {
        await storeUserKey(null)
        await deleteUserCaches(null)
      } catch {
        // Best effort: with no key, cached entries are never served.
      }
    })())
  }
})
