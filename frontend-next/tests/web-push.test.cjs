const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const ts = require("typescript")

const root = path.resolve(__dirname, "..")
const compiled = ts.transpileModule(fs.readFileSync(path.join(root, "src/lib/web-push.ts"), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText

function fixture(options = {}) {
  const calls = []
  let local = null
  let serial = 0
  let owned = options.owned ?? true
  let registrations = 0
  const config = { configured: true, public_key: "AQID", subscription_count: 0, ...options.config }
  function subscription(endpoint = "https://fcm.googleapis.com/old", key = [1, 2, 3]) {
    const sub = {
      endpoint,
      options: { applicationServerKey: new Uint8Array(key).buffer },
      toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "fixture", auth: "fixture" } } },
      async unsubscribe() { calls.push("unsubscribe:" + endpoint); if (local === sub) local = null; return true },
    }
    return sub
  }
  if (options.existing) local = subscription(undefined, options.oldKey || [1, 2, 3])
  const registration = {
    scope: "https://jotty.example/",
    active: options.inactive ? null : { state: "activated" },
    pushManager: {
      async getSubscription() { return local },
      async subscribe(settings) {
        calls.push({ subscribe: Array.from(new Uint8Array(settings.applicationServerKey)), visible: settings.userVisibleOnly })
        local = subscription("https://fcm.googleapis.com/new-" + ++serial)
        return local
      },
    },
  }
  const Notification = {
    permission: options.permission || "default",
    async requestPermission() { calls.push("permission"); this.permission = options.grant || "granted"; return this.permission },
  }
  const navigator = {
    userAgent: options.ios ? "iPhone" : "Desktop Chromium",
    platform: "Linux", maxTouchPoints: 0,
    serviceWorker: {
      async getRegistration() { return options.noRegistration && !registrations ? undefined : registration },
      async register() { calls.push("register"); registrations++; return registration },
      ready: options.inactive ? new Promise(() => {}) : Promise.resolve(registration),
    },
  }
  const stored = new Map(options.storedAccount ? [["jotty.push.account", options.storedAccount]] : [])
  const localStorage = { getItem: (key) => stored.get(key) || null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) }
  const window = { isSecureContext: options.secure ?? true, Notification, PushManager: function () {}, matchMedia: () => ({ matches: !!options.standalone }), localStorage }
  if (options.unsupported) delete window.PushManager
  async function fetchApiClient(endpoint, request = {}) {
    const route = endpoint.replace("/v1/notifications/push", "")
    const body = request.body ? JSON.parse(request.body) : undefined
    calls.push({ path: route, method: request.method, body })
    if (options.api) {
      const override = await options.api(route, request, body)
      if (override) return override
    }
    if (route === "/config") return Response.json(config)
    if (route === "/status") return Response.json({ subscribed: owned, subscription_id: owned ? 8 : null })
    if (route === "/subscriptions" && request.method === "POST") { owned = true; return Response.json({ subscription_id: 9 }, { status: 201 }) }
    return new Response(null, { status: 204 })
  }
  const module = { exports: {} }
  vm.runInNewContext(compiled, {
    module, exports: module.exports, require: () => ({ fetchApiClient }),
    window, navigator, Notification, Promise, Uint8Array, atob, AbortController, DOMException,
    setTimeout: (fn, ms) => setTimeout(fn, options.fastTimeout ? 5 : ms), clearTimeout,
  })
  return { helper: module.exports, calls, get local() { return local }, Notification, window, navigator }
}

test("detects secure-origin, platform, installed-iOS, and unsupported states", () => {
  assert.equal(fixture({ secure: false }).helper.webPushSupport(), "needs-https")
  assert.equal(fixture({ ios: true }).helper.webPushSupport(), "ios-install")
  assert.equal(fixture({ ios: true, standalone: true }).helper.webPushSupport(), "supported")
  assert.equal(fixture({ unsupported: true }).helper.webPushSupport(), "unsupported")
  assert.equal(fixture().helper.webPushSupport(), "supported")
})

test("loading settings never prompts permission or installs a service worker", async () => {
  const f = fixture({ noRegistration: true })
  const state = await f.helper.loadWebPushState()
  assert.equal(state.subscription_id, null)
  assert.ok(!f.calls.includes("permission"))
  assert.ok(!f.calls.includes("register"))
})

test("permission request begins synchronously before any network request", async () => {
  const f = fixture({ noRegistration: true })
  const pending = f.helper.enableWebPush()
  assert.equal(f.calls[0], "permission")
  const result = await pending
  assert.equal(result.subscription_id, 9)
  const subscribe = f.calls.find((call) => call.subscribe)
  assert.deepEqual(subscribe.subscribe, [1, 2, 3])
  assert.equal(subscribe.visible, true)
  assert.ok(f.calls.find((call) => call.path === "/subscriptions").body.keys)
})

test("denied and dismissed permission do not register or contact the API", async () => {
  for (const [grant, expected] of [["denied", "denied"], ["default", "dismissed"]]) {
    const f = fixture({ grant })
    assert.equal(await f.helper.enableWebPush(), expected)
    assert.deepEqual(f.calls, ["permission"])
  }
})

test("unconfigured backend and insecure browser cannot enable push", async () => {
  const noConfig = fixture({ config: { configured: false } })
  await assert.rejects(noConfig.helper.enableWebPush(), /not been configured/)
  assert.equal(noConfig.local, null)
  const insecure = fixture({ secure: false })
  await assert.rejects(insecure.helper.enableWebPush(), /cannot enable/)
  assert.deepEqual(insecure.calls, [])
})

test("valid existing owned subscription is reused without device replacement", async () => {
  const f = fixture({ existing: true, permission: "granted" })
  await f.helper.enableWebPush()
  assert.ok(!f.calls.some((call) => typeof call === "string" && call.startsWith("unsubscribe")))
  assert.ok(!f.calls.some((call) => call.subscribe))
  assert.equal(f.calls.find((call) => call.path === "/subscriptions").body.endpoint, "https://fcm.googleapis.com/old")
})

test("rotated server keys and another account binding get a fresh endpoint", async () => {
  for (const options of [{ oldKey: [9, 9] }, { owned: false }]) {
    const f = fixture({ existing: true, permission: "granted", ...options })
    await f.helper.enableWebPush()
    assert.ok(f.calls.includes("unsubscribe:https://fcm.googleapis.com/old"))
    assert.equal(f.calls.find((call) => call.path === "/subscriptions" && call.method === "POST").body.endpoint, "https://fcm.googleapis.com/new-1")
    assert.equal(f.calls.some((call) => call.method === "DELETE"), !!options.oldKey)
  }
})

test("failed enrollment rolls back a newly created browser subscription", async () => {
  const f = fixture({ noRegistration: true, api: (route) => route === "/subscriptions" ? Response.json({ detail: "Try later" }, { status: 503 }) : null })
  await assert.rejects(f.helper.enableWebPush(), /Try later/)
  assert.equal(f.local, null)
})

test("a registration conflict replaces an existing endpoint at most once", async () => {
  let saves = 0
  const f = fixture({ existing: true, api: (route, request) => route === "/subscriptions" && request.method === "POST" && ++saves === 1 ? Response.json({ detail: "Already bound" }, { status: 409 }) : null })
  assert.equal((await f.helper.enableWebPush()).subscription_id, 9)
  assert.equal(saves, 2)
  assert.equal(f.local.endpoint, "https://fcm.googleapis.com/new-1")
})

test("a previously enabled device replaces an expired endpoint without prompting again", async () => {
  const f = fixture({ existing: true, owned: false, permission: "granted", storedAccount: "owner" })
  await Promise.all([
    f.helper.reconcileWebPushAccount("owner"),
    f.helper.reconcileWebPushAccount("owner", true),
  ])
  assert.equal(f.local.endpoint, "https://fcm.googleapis.com/new-1")
  assert.equal(f.calls.filter((call) => call.subscribe).length, 1)
  assert.equal(f.calls.find((call) => call.path === "/subscriptions").body.expected_account, "owner")
  assert.ok(!f.calls.includes("permission"))
})

test("returning online restores a removed local subscription while notifications remain enabled", async () => {
  const f = fixture({ permission: "granted", storedAccount: "owner" })
  await f.helper.reconcileWebPushAccount("owner")
  assert.ok(f.local)
  await f.helper.disableWebPush()
  await f.helper.reconcileWebPushAccount("owner", true)
  assert.equal(f.local, null)
})

test("recovery does not prompt when browser permission must be granted again", async () => {
  const f = fixture({ permission: "default", storedAccount: "owner" })
  await f.helper.reconcileWebPushAccount("owner")
  assert.equal(f.local, null)
  assert.deepEqual(f.calls, [])
})

test("recovery preserves the local subscription when the signed-in account changed", async () => {
  const f = fixture({
    existing: true, permission: "granted", storedAccount: "owner",
    api: (path) => path === "/status" ? Response.json({}, { status: 403 }) : null,
  })
  await assert.rejects(f.helper.reconcileWebPushAccount("owner"), { status: 403 })
  assert.equal(f.local.endpoint, "https://fcm.googleapis.com/old")
  assert.equal(f.calls.some((call) => call.path === "/subscriptions"), false)
})

test("account reconciliation removes another account’s local endpoint only", async () => {
  const f = fixture({ existing: true, owned: false })
  await f.helper.reconcileWebPushAccount()
  assert.equal(f.local, null)
  assert.ok(!f.calls.some((call) => call.method === "DELETE"))
  assert.ok(!f.calls.includes("permission"))
})

test("switching accounts clears the previous device binding even when API is offline", async () => {
  const f = fixture({ existing: true, storedAccount: "old-user", api: () => { throw new Error("Offline") } })
  await f.helper.reconcileWebPushAccount("new-user")
  assert.equal(f.local, null)
  assert.ok(!f.calls.some((call) => call.path))
  assert.equal(f.window.localStorage.getItem("jotty.push.account"), null)
})

test("disable removes device even if backend cleanup fails", async () => {
  const f = fixture({ existing: true, api: (route, request) => request.method === "DELETE" ? Response.json({ detail: "Offline" }, { status: 503 }) : null })
  await assert.rejects(f.helper.disableWebPush(), /disabled in this browser/)
  assert.equal(f.local, null)
})

test("disable tolerates a missing or foreign backend registration", async () => {
  const f = fixture({ existing: true, api: (route, request) => request.method === "DELETE" ? Response.json({ detail: "Not found" }, { status: 404 }) : null })
  await f.helper.disableWebPush()
  assert.equal(f.local, null)
})

test("test action targets the current owned subscription ID", async () => {
  const f = fixture()
  await f.helper.testWebPush(42)
  assert.deepEqual(f.calls[0], { path: "/test", method: "POST", body: { subscription_id: 42 } })
})

test("inactive service-worker readiness is bounded", async () => {
  const f = fixture({ noRegistration: true, inactive: true, fastTimeout: true })
  await assert.rejects(f.helper.enableWebPush(), /did not become ready/)
})

test("logout cleanup does not block logout after backend failure", async () => {
  const f = fixture({ existing: true, api: (route, request) => request.method === "DELETE" ? Response.json({ detail: "Offline" }, { status: 503 }) : null })
  await f.helper.cleanupWebPushOnLogout()
  assert.equal(f.local, null)
})

function workerFixture({ endpoint = "https://fcm.googleapis.com/example", clients = [] } = {}) {
  const listeners = {}
  const notifications = []
  const opened = []
  const old = [{ tag: "event-1", closed: false, close() { this.closed = true } }, { tag: "other", closed: false, close() { this.closed = true } }]
  const self = {
    location: { origin: "https://jotty.example" },
    addEventListener: (name, handler) => { listeners[name] = handler },
    skipWaiting: async () => {},
    registration: {
      pushManager: { getSubscription: async () => ({ endpoint }) },
      getNotifications: async () => old,
      showNotification: async (title, options) => { notifications.push({ title, ...options }) },
    },
    clients: {
      claim: async () => {}, matchAll: async () => clients,
      openWindow: async (url) => { opened.push(url) },
    },
  }
  vm.runInNewContext(fs.readFileSync(path.join(root, "public/sw.js"), "utf8"), { self, URL })
  async function event(name, values) {
    let pending
    listeners[name]({ ...values, waitUntil: (promise) => { pending = promise } })
    await pending
  }
  return { listeners, notifications, opened, old, event }
}

test("service worker displays push and preserves a same-origin task link", async () => {
  const f = workerFixture()
  await f.event("push", { data: { json: () => ({ title: "Task reminder", body: "Review plan", tag: "event-1", url: "/tasks/7" }) } })
  assert.equal(f.notifications[0].data.url, "https://jotty.example/tasks/7")
  assert.equal(f.notifications[0].body, "Review plan")
})

function cachingWorker() {
  const listeners = {}
  const store = new Map()
  const cacheApi = {
    async open(name) {
      if (!store.has(name)) store.set(name, new Map())
      const entries = store.get(name)
      const keyOf = (value) => (typeof value === "string" ? value : value.url)
      return {
        async match(request) { const hit = entries.get(keyOf(request)); return hit ? hit.clone() : undefined },
        async put(request, response) { entries.set(keyOf(request), response) },
        async add(request) { entries.set(keyOf(request), new Response("offline")) },
        async delete(request) { return entries.delete(keyOf(request)) },
      }
    },
    async keys() { return [...store.keys()] },
    async delete(name) { return store.delete(name) },
  }
  const state = { online: true, fetches: 0 }
  const self = {
    location: { origin: "https://jotty.example" },
    addEventListener: (name, handler) => { listeners[name] = handler },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  }
  async function fetchMock() {
    state.fetches += 1
    if (!state.online) throw new TypeError("offline")
    return new Response(JSON.stringify([{ id: 1 }]), { status: 200 })
  }
  vm.runInNewContext(fs.readFileSync(path.join(root, "public/sw.js"), "utf8"), {
    self, URL, caches: cacheApi, fetch: fetchMock, Response, Request: function (url) { this.url = url }, setTimeout, clearTimeout,
  })
  let installed
  listeners.install({ waitUntil: (promise) => { installed = promise } })
  async function request(method, pathname, mode = "cors") {
    await installed
    let responded
    listeners.fetch({ request: { method, url: `https://jotty.example${pathname}`, mode }, respondWith: (promise) => { responded = promise } })
    return responded ? await responded : undefined
  }
  async function message(data) {
    let pending
    listeners.message({ data, waitUntil: (promise) => { pending = promise } })
    await pending
  }
  const cacheNames = () => [...store.keys()].filter((name) => name.startsWith("jotty-data-") || name.startsWith("jotty-pages-"))
  return { request, message, state, cacheNames }
}

const KEY_A = "a".repeat(64)
const KEY_B = "b".repeat(64)

test("worker neither stores nor serves cached API data without a user key", async () => {
  const f = cachingWorker()
  const first = await f.request("GET", "/api/v1/tasks")
  assert.equal(first.status, 200)
  assert.deepEqual(f.cacheNames(), [])
  f.state.online = false
  await assert.rejects(f.request("GET", "/api/v1/tasks"))
  const page = await f.request("GET", "/overview", "navigate")
  assert.equal(await page.text(), "offline")
})

test("worker serves cached data for the current user and drops the previous user's caches", async () => {
  const f = cachingWorker()
  await f.message({ type: "jotty:set-user", userKey: KEY_A })
  await f.request("GET", "/api/v1/tasks")
  await f.request("GET", "/overview", "navigate")
  assert.deepEqual(f.cacheNames().sort(), [`jotty-data-v1-${KEY_A}`, `jotty-pages-v1-${KEY_A}`])
  f.state.online = false
  const cached = await f.request("GET", "/api/v1/tasks")
  assert.deepEqual(await cached.json(), [{ id: 1 }])

  await f.message({ type: "jotty:set-user", userKey: KEY_B })
  assert.deepEqual(f.cacheNames(), [])
  const afterSwitch = await f.request("GET", "/api/v1/tasks")
  assert.equal(afterSwitch.status, 503)
  await f.message({ type: "jotty:clear-data" })
  f.state.online = true
  await f.request("GET", "/api/v1/tasks")
  assert.deepEqual(f.cacheNames(), [])
})

test("worker never caches non-GET requests or auth routes", async () => {
  const f = cachingWorker()
  await f.message({ type: "jotty:set-user", userKey: KEY_A })
  assert.equal(await f.request("POST", "/api/v1/tasks"), undefined)
  assert.equal(await f.request("PATCH", "/api/v1/tasks/1"), undefined)
  assert.equal(await f.request("GET", "/api/v1/auth/me"), undefined)
  assert.equal(f.state.fetches, 0)
  assert.deepEqual(f.cacheNames(), [])
})

test("service worker handles malformed payload and refuses external navigation", async () => {
  const f = workerFixture()
  await f.event("push", { data: { json: () => { throw new Error("bad JSON") }, text: () => "Reminder" } })
  assert.equal(f.notifications[0].body, "Reminder")
  await f.event("push", { data: { json: () => ({ url: "https://other.example/phishing" }) } })
  assert.equal(f.notifications[1].data.url, "https://jotty.example/overview")
})

test("Apple notification replacement closes only the matching tag", async () => {
  const f = workerFixture({ endpoint: "https://web.push.apple.com/example" })
  await f.event("push", { data: { json: () => ({ tag: "event-1" }) } })
  assert.equal(f.old[0].closed, true)
  assert.equal(f.old[1].closed, false)
})

test("notification click navigates and focuses an existing app window", async () => {
  let navigated, focused = false, closed = false
  const client = { url: "https://jotty.example/overview", navigate: async (url) => { navigated = url; return client }, focus: async () => { focused = true } }
  const f = workerFixture({ clients: [client] })
  await f.event("notificationclick", { notification: { data: { url: "/tasks/42" }, close: () => { closed = true } } })
  assert.equal(navigated, "https://jotty.example/tasks/42")
  assert.equal(focused, true)
  assert.equal(closed, true)
  assert.deepEqual(f.opened, [])
})

test("notification click opens a safe app URL when no window exists", async () => {
  const f = workerFixture()
  await f.event("notificationclick", { notification: { data: { url: "javascript:alert(1)" }, close() {} } })
  assert.deepEqual(f.opened, ["https://jotty.example/overview"])
})
