import { expect, seededFile, test } from "./support/fixtures"
import { FRONTEND_URL, USERS, type UserKey } from "./support/env"
import { cacheNames, waitForOfflineReady, waitForPageCached } from "./support/offline"

const seed = seededFile()

// Fresh browser contexts: logging out must not revoke the shared stored session of the other specs.
test.use({ storageState: { cookies: [], origins: [] } })

async function login(page: import("@playwright/test").Page, user: UserKey) {
  await page.goto(`${FRONTEND_URL}/login`)
  await page.locator("#identifier").fill(USERS[user].username)
  await page.locator("#password").fill(USERS[user].password)
  await page.getByRole("button", { name: "Login" }).click()
  await page.waitForURL("**/overview")
}

async function logout(page: import("@playwright/test").Page) {
  await page.locator("#profile-menu-trigger").click()
  await page.getByRole("menuitem", { name: "Log out" }).click()
  await expect(page).toHaveURL(/\/login/)
}

function userKey(page: import("@playwright/test").Page, username: string) {
  return page.evaluate(async (name) => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name))
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
  }, username)
}

test("another account never sees the previous account's cached data", async ({ page, context }) => {
  const ownerProject = seed().owner.projects["E2E Project"]
  const ownerKey = await (async () => {
    await page.goto(`${FRONTEND_URL}/login`)
    return userKey(page, USERS.owner.username)
  })()

  await login(page, "owner")
  await expect(page.getByRole("link", { name: "E2E Project" })).toBeVisible()
  await waitForOfflineReady(page)
  await page.goto(`/projects/${ownerProject}?view=list`)
  // By role: while the page streams in, a hidden copy of the row exists for a moment.
  await expect(page.getByRole("button", { name: /Write quarterly report/ })).toBeVisible()
  await waitForPageCached(page)
  expect((await cacheNames(page)).some((name) => name.endsWith(`-${ownerKey}`))).toBe(true)

  await logout(page)

  await login(page, "other")
  await expect(page.getByRole("link", { name: "Other Private Project" })).toBeVisible()
  await expect(page.getByText("E2E Project")).toHaveCount(0)
  await expect(page.getByText("Write quarterly report")).toHaveCount(0)
  await waitForOfflineReady(page)
  await page.goto("/overview")
  await expect(page.getByText("Other secret task", { exact: true })).toBeVisible()

  // The previous account's caches are gone.
  await expect.poll(async () => (await cacheNames(page)).some((name) => name.endsWith(`-${ownerKey}`))).toBe(false)

  // Offline, the other account still renders its own data and nothing from the owner.
  await waitForPageCached(page)
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible()
  await expect(page.getByText("E2E Project")).toHaveCount(0)
  await expect(page.getByText("Write quarterly report")).toHaveCount(0)
  await page.goto(`/projects/${ownerProject}?view=list`).catch(() => undefined)
  await expect(page.getByText("Write quarterly report")).toHaveCount(0)
  await context.setOffline(false)
})
