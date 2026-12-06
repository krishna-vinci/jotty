/*
 * Run with Playwright available (for example the existing browser-test image):
 * JOTTY_BROWSER_URL=http://frontend:5173 JOTTY_BROWSER_TOKEN=<session JWT>
 * node tests/web-push.browser.cjs
 *
 * The app shell uses the supplied normal session. Push permissions, browser
 * subscriptions and push HTTP endpoints are mocked. No real device enrollment,
 * permission prompt or message delivery occurs. These tests do not prove HTTPS
 * availability or receipt of an actual OS notification.
 */
const assert = require("node:assert/strict")
const { chromium } = require("playwright")

const base = process.env.JOTTY_BROWSER_URL
const token = process.env.JOTTY_BROWSER_TOKEN
if (!base || !token) throw new Error("JOTTY_BROWSER_URL and JOTTY_BROWSER_TOKEN are required")

async function scenario(browser, options = {}) {
  const context = await browser.newContext({
    viewport: options.mobile ? { width: 390, height: 844 } : { width: 1440, height: 1100 },
  })
  await context.addCookies([{ name: "jotty_token", value: token, url: base }])
  await context.addInitScript(({ support, denied }) => {
    const calls = []
    window.__webPushCalls = calls
    let permission = denied ? "denied" : "default"
    Object.defineProperty(window, "isSecureContext", { value: support !== "insecure" })
    if (support === "ios") Object.defineProperty(navigator, "userAgent", { value: "iPhone Safari" })
    Object.defineProperty(window, "Notification", {
      value: class {
        static get permission() { return permission }
        static requestPermission() {
          calls.push({ operation: "permission", userActivation: navigator.userActivation.isActive })
          permission = "granted"
          return Promise.resolve(permission)
        }
      },
    })
    Object.defineProperty(window, "PushManager", { value: class {} })
    let registered = false
    let current = null
    let next = 0
    const registration = {
      scope: new URL("/", location.href).href,
      active: { state: "activated" },
      pushManager: {
        async getSubscription() { return current },
        async subscribe(settings) {
          calls.push({ operation: "subscribe", userVisibleOnly: settings.userVisibleOnly })
          const sub = {
            endpoint: "https://fcm.googleapis.com/mock-" + ++next,
            options: { applicationServerKey: new Uint8Array([1, 2, 3]).buffer },
            toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "mock", auth: "mock" } } },
            async unsubscribe() { calls.push({ operation: "unsubscribe" }); if (current === sub) current = null; return true },
          }
          current = sub
          return sub
        },
      },
    }
    Object.defineProperty(navigator, "serviceWorker", { value: {
      async getRegistration() { return registered ? registration : undefined },
      async register() { registered = true; return registration },
      ready: Promise.resolve(registration),
    } })
  }, { support: options.support || "supported", denied: !!options.denied })
  const calls = []
  let subscribed = false
  await context.route("**/api/v1/notifications/push/**", async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace("/api/v1/notifications/push", "")
    const body = request.postDataJSON()
    calls.push({ path, method: request.method(), body })
    if (path === "/config") return route.fulfill({ json: { configured: options.configured !== false, public_key: "AQID", subscription_count: subscribed ? 1 : 0 } })
    if (path === "/status") return route.fulfill({ json: { subscribed, subscription_id: subscribed ? 9 : null } })
    if (path === "/subscriptions" && request.method() === "POST") { subscribed = true; return route.fulfill({ status: 201, json: { subscription_id: 9 } }) }
    if (path === "/subscriptions" && request.method() === "DELETE") { subscribed = false; return route.fulfill({ status: 204 }) }
    if (path === "/test") return route.fulfill({ json: { accepted: true } })
    throw new Error("Unexpected push request")
  })
  const page = await context.newPage()
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(base + "/settings/notifications", { waitUntil: "networkidle" })
  await page.getByText("Web Push reminders", { exact: true }).waitFor()
  return { context, page, calls, errors }
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] })
  try {
    const publicContext = await browser.newContext()
    for (const asset of ["/sw.js", "/manifest.webmanifest"]) {
      const response = await publicContext.request.get(base + asset, { maxRedirects: 0 })
      assert.equal(response.status(), 200, asset + " must be public for browser installation and updates")
    }
    const protectedPage = await publicContext.request.get(base + "/settings/notifications", { maxRedirects: 0 })
    assert.equal(protectedPage.status(), 307)
    assert.equal(new URL(protectedPage.headers().location, base).pathname, "/login")
    await publicContext.close()
    for (const options of [{ support: "insecure" }, { support: "ios" }, { denied: true }, { configured: false }]) {
      const f = await scenario(browser, options)
      assert.equal(await f.page.getByRole("button", { name: "Enable on this device", exact: true }).isDisabled(), true)
      const message = options.support === "insecure" ? "trusted HTTPS address"
        : options.support === "ios" ? "Add to Home Screen"
        : options.denied ? "Notifications are blocked for this site"
        : "Web Push is not configured on this server yet"
      await f.page.getByText(message, { exact: false }).waitFor()
      assert.deepEqual(f.errors, [])
      await f.context.close()
    }
    for (const mobile of [false, true]) {
      const f = await scenario(browser, { mobile })
      await f.page.getByRole("button", { name: "Enable on this device", exact: true }).click()
      await f.page.getByText("Enabled on this device", { exact: true }).waitFor()
      const permissionCalls = await f.page.evaluate(() => window.__webPushCalls.filter((call) => call.operation === "permission"))
      assert.equal(permissionCalls.length, 1)
      assert.equal(permissionCalls[0].userActivation, true)
      await f.page.getByRole("button", { name: "Send test notification", exact: true }).click()
      await f.page.getByText("The test was accepted by the push service", { exact: false }).waitFor()
      assert.equal(f.calls.find((call) => call.path === "/test").body.subscription_id, 9)
      await f.page.getByRole("button", { name: "Disable on this device", exact: true }).click()
      await f.page.getByText("Not enabled on this device", { exact: true }).waitFor()
      assert.equal(f.calls.filter((call) => call.method === "DELETE").length, 1)
      await f.page.getByRole("button", { name: "Enable on this device", exact: true }).click()
      await f.page.getByText("Enabled on this device", { exact: true }).waitFor()
      assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await f.page.locator("#profile-menu-trigger").click()
      await f.page.getByRole("menuitem", { name: "Log out" }).click()
      await f.page.waitForURL("**/login")
      assert.equal(f.calls.filter((call) => call.method === "DELETE").length, 2)
      assert.deepEqual(f.errors, [])
      await f.context.close()
    }
    console.log("PASS: Web Push UI capability states and desktop/mobile enable, test, disable and logout using mocked browser push")
  } finally {
    await browser.close()
  }
})().catch((error) => { console.error(error.message); process.exit(1) })
