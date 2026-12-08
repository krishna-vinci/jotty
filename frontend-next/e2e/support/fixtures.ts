import { test as base, expect, type Page } from "@playwright/test"

import { Api } from "./api"
import { reseed, type SeedData } from "./seed"

export { expect }

/**
 * Re-seeds the isolated database once for the spec file that calls this and
 * returns an accessor for the created ids. Call it at the top level of a file.
 */
export function seededFile(options: { each?: boolean } = {}): () => SeedData {
  let data: SeedData | null = null
  if (options.each) {
    base.beforeEach(() => {
      data = reseed()
    })
  } else {
    base.beforeAll(() => {
      data = reseed()
    })
  }
  return () => {
    if (!data) throw new Error("Seed data is not ready")
    return data
  }
}

export const test = base.extend<{ ownerApi: Api; adminApi: Api }>({
  ownerApi: async ({}, provide) => {
    const api = await Api.as("owner")
    await provide(api)
    await api.dispose()
  },
  adminApi: async ({}, provide) => {
    const api = await Api.as("admin")
    await provide(api)
    await api.dispose()
  },
})

/** Waits until the toast with the given text is visible and returns its locator. */
export function toast(page: Page, text: string | RegExp) {
  return page.locator("[data-sonner-toast]").filter({ hasText: text }).first()
}

export async function clickToastAction(page: Page, toastText: string | RegExp, action: string) {
  const item = toast(page, toastText)
  await expect(item).toBeVisible()
  await item.getByRole("button", { name: action }).click()
}

export function taskRow(page: Page, title: string) {
  return page.locator('[role="button"][tabindex="0"]').filter({ hasText: title }).first()
}
