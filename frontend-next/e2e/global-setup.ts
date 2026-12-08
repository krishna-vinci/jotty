import fs from "node:fs"

import { chromium, type FullConfig } from "@playwright/test"

import { AUTH_DIR, FRONTEND_URL, USERS, assertIsolatedStack, authFile, type UserKey } from "./support/env"
import { reseed } from "./support/seed"

async function login(user: UserKey) {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ baseURL: FRONTEND_URL, timezoneId: "UTC", locale: "en-US" })
    const page = await context.newPage()
    await page.goto("/login")
    await page.locator("#identifier").fill(USERS[user].username)
    await page.locator("#password").fill(USERS[user].password)
    await page.getByLabel("Keep me signed in on this device").check()
    await page.getByRole("button", { name: "Login" }).click()
    await page.waitForURL("**/overview")
    await context.storageState({ path: authFile(user) })
  } finally {
    await browser.close()
  }
}

export default async function globalSetup(_config: FullConfig) {
  void _config
  assertIsolatedStack()
  fs.mkdirSync(AUTH_DIR, { recursive: true })
  reseed()
  await login("owner")
  await login("other")
  await login("admin")
}
