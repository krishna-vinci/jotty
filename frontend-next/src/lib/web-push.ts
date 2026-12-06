import { fetchApiClient } from "@/lib/api-client"

export type PushSupport = "supported" | "needs-https" | "ios-install" | "unsupported"

export interface WebPushConfig {
  configured: boolean
  public_key: string | null
  subscription_count: number
}

export interface WebPushState {
  config: WebPushConfig
  subscription_id: number | null
}

export class PushApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = "PushApiError"
  }
}

const API_ROOT = "/v1/notifications/push"
const TIMEOUT_MS = 12_000
const ACCOUNT_KEY = "jotty.push.account"
const MUTATION_LOCK = "jotty.web-push"
let pendingMutation: Promise<unknown> = Promise.resolve()
let currentAccount: string | null = null

function storedAccount(): string | null {
  try { return window.localStorage.getItem(ACCOUNT_KEY) } catch { return null }
}

function rememberAccount(account: string | null) {
  try {
    if (account) window.localStorage.setItem(ACCOUNT_KEY, account)
    else window.localStorage.removeItem(ACCOUNT_KEY)
  } catch {
    // Storage can be unavailable in private browser modes; server checks remain.
  }
}

function serialize<T>(work: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => navigator.locks
    ? await navigator.locks.request(MUTATION_LOCK, work)
    : work()
  const result = pendingMutation.then(run, run)
  pendingMutation = result.catch(() => undefined)
  return result
}

export function webPushSupport(): PushSupport {
  if (typeof window === "undefined" || typeof navigator === "undefined") return "unsupported"
  if (!window.isSecureContext) return "needs-https"
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  const standalone = window.matchMedia("(display-mode: standalone)").matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true
  if (ios && !standalone) return "ios-install"
  if (!("Notification" in window) || !("PushManager" in window) || !("serviceWorker" in navigator)) return "unsupported"
  return "supported"
}

export function webPushPermission(): NotificationPermission | "unsupported" {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission
}

async function bounded<T>(promise: Promise<T>, message: string, delay = TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), delay) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function pushApi<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const response = await fetchApiClient(`${API_ROOT}${path}`, {
      method,
      cache: "no-store",
      signal: controller.signal,
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    })
    if (!response.ok) {
      const payload = await response.json().catch(() => null)
      throw new PushApiError(typeof payload?.detail === "string" ? payload.detail : "Jotty could not update this browser’s notifications.", response.status)
    }
    return response.status === 204 ? undefined as T : await response.json() as T
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw new Error("Jotty did not respond. Check your connection and try again.")
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function keyBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/")
  const raw = atob(base64 + "=".repeat((4 - base64.length % 4) % 4))
  return Uint8Array.from(raw, (character) => character.charCodeAt(0))
}

function matchesKey(subscription: PushSubscription, wanted: Uint8Array): boolean {
  const existing = subscription.options.applicationServerKey
  if (!existing) return false
  const bytes = new Uint8Array(existing)
  return bytes.length === wanted.length && bytes.every((value, index) => value === wanted[index])
}

async function registration(create: boolean): Promise<ServiceWorkerRegistration | null> {
  if (webPushSupport() !== "supported") return null
  const current = await bounded(navigator.serviceWorker.getRegistration("/"), "Could not check this browser’s service worker.")
  if (!current && !create) return null
  const registered = create
    ? await bounded(navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }), "Could not register Jotty’s service worker.")
    : current!
  if (registered.active?.state === "activated") return registered
  const ready = await bounded(navigator.serviceWorker.ready, "Jotty’s service worker did not become ready. Reload the page and try again.")
  if (ready.scope !== registered.scope) throw new Error("A different service worker controls this page. Reload Jotty and try again.")
  return ready
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const worker = await registration(false)
  return worker ? bounded(worker.pushManager.getSubscription(), "Could not check this browser’s subscription.") : null
}

export function getWebPushConfig(): Promise<WebPushConfig> {
  return pushApi<WebPushConfig>("/config")
}

async function subscriptionStatus(subscription: PushSubscription, account?: string | null): Promise<number | null> {
  const result = await pushApi<{ subscribed: boolean; subscription_id: number | null }>("/status", "POST", {
    endpoint: subscription.endpoint,
    ...(account ? { expected_account: account } : {}),
  })
  return result.subscribed ? result.subscription_id : null
}

function saveSubscription(subscription: PushSubscription, account: string | null) {
  return pushApi<{ subscription_id: number }>("/subscriptions", "POST", {
    ...subscription.toJSON(),
    ...(account ? { expected_account: account } : {}),
  })
}

export async function loadWebPushState(): Promise<WebPushState> {
  await pendingMutation
  const config = await getWebPushConfig()
  if (webPushSupport() !== "supported") return { config, subscription_id: null }
  const subscription = await currentSubscription()
  return { config, subscription_id: subscription ? await subscriptionStatus(subscription) : null }
}

export function enableWebPush(): Promise<{ subscription_id: number } | "denied" | "dismissed"> {
  if (webPushSupport() !== "supported") return Promise.reject(new Error("This browser cannot enable Web Push on the current Jotty URL."))
  // Begin the permission request inside the click handler, before network awaits.
  const permission = Notification.permission === "granted"
    ? Promise.resolve<NotificationPermission>("granted")
    : Notification.requestPermission()
  const account = currentAccount
  return serialize(async () => {
    const granted = await permission
    if (granted !== "granted") return granted === "denied" ? "denied" : "dismissed"
    return connectWebPush(account)
  })
}

async function connectWebPush(account: string | null): Promise<{ subscription_id: number }> {
  const config = await getWebPushConfig()
  if (!config.configured || !config.public_key) throw new Error("Web Push has not been configured on this Jotty server.")
  const worker = await registration(true)
  if (!worker) throw new Error("Jotty’s service worker is unavailable.")
  const serverKey = keyBytes(config.public_key)
  let subscription = await bounded(worker.pushManager.getSubscription(), "Could not check this browser’s subscription.")
  if (subscription) {
    const ownedId = await subscriptionStatus(subscription, account)
    if (!matchesKey(subscription, serverKey) || ownedId === null) {
      if (ownedId !== null) await pushApi<void>("/subscriptions", "DELETE", { endpoint: subscription.endpoint })
      const removed = await bounded(subscription.unsubscribe(), "Could not replace an old browser subscription.")
      if (!removed) throw new Error("Could not replace an old browser subscription. Reload Jotty and try again.")
      subscription = null
    }
  }
  const existing = subscription !== null
  const subscribe = () => bounded(
    worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey }),
    "The browser could not create a push subscription. Try again.",
  )
  subscription ??= await subscribe()
  try {
    const saved = await saveSubscription(subscription, account)
    if (account === currentAccount) rememberAccount(account)
    return saved
  } catch (error) {
    if (existing && error instanceof PushApiError && error.status === 409) {
      const removed = await bounded(subscription.unsubscribe(), "Could not replace an old browser subscription.")
      if (!removed) throw new Error("Could not replace an old browser subscription. Reload Jotty and try again.")
      const replacement = await subscribe()
      try {
        const saved = await saveSubscription(replacement, account)
        if (account === currentAccount) rememberAccount(account)
        return saved
      } catch (replacementError) {
        await bounded(replacement.unsubscribe(), "Could not clear an incomplete browser subscription.").catch(() => undefined)
        throw replacementError
      }
    }
    if (!existing) await bounded(subscription.unsubscribe(), "Could not clear an incomplete browser subscription.").catch(() => undefined)
    throw error
  }
}

export function disableWebPush(): Promise<void> {
  return serialize(async () => {
    rememberAccount(null)
    const subscription = await currentSubscription()
    if (!subscription) return
    let cleanupError: unknown
    try {
      await pushApi<void>("/subscriptions", "DELETE", { endpoint: subscription.endpoint })
    } catch (error) {
      if (!(error instanceof PushApiError && error.status === 404)) cleanupError = error
    }
    const removed = await bounded(subscription.unsubscribe(), "Could not disable notifications in this browser.")
    if (!removed) throw new Error("Could not disable notifications in this browser. Try again.")
    if (cleanupError) throw new Error("Notifications are disabled in this browser. Server cleanup could not finish; refresh when your connection is restored.")
  })
}

export function reconcileWebPushAccount(account?: string, retry = false): Promise<void> {
  if (!retry) currentAccount = account || null
  if (webPushSupport() !== "supported") return Promise.resolve()
  return serialize(async () => {
    const previousAccount = storedAccount()
    if (retry && (!account || currentAccount !== account || previousAccount !== account)) return

    const subscription = await currentSubscription()
    if (account && previousAccount && account !== previousAccount) {
      // Clear the previous account's endpoint even if the server is offline.
      rememberAccount(null)
      if (subscription) await bounded(subscription.unsubscribe(), "Could not clear another account’s browser subscription.")
      return
    }

    if (subscription && await subscriptionStatus(subscription, account) !== null) {
      if (account === currentAccount && account) rememberAccount(account)
      return
    }
    if (account && account === currentAccount && previousAccount === account) {
      // Only restore an earlier opt-in. A background check cannot request permission.
      if (Notification.permission === "granted") await connectWebPush(account)
    } else if (subscription) {
      await bounded(subscription.unsubscribe(), "Could not clear another account’s browser subscription.")
    }
  })
}

export async function cleanupWebPushOnLogout(): Promise<void> {
  currentAccount = null
  rememberAccount(null)
  if (webPushSupport() !== "supported") return
  await bounded(disableWebPush(), "Browser notification cleanup is taking too long.", 3_000).catch(() => undefined)
}

export async function testWebPush(subscriptionId: number): Promise<void> {
  await pushApi("/test", "POST", { subscription_id: subscriptionId })
}
