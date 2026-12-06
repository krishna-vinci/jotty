import type { Page } from "@playwright/test"

import { expect } from "./fixtures"

/** Waits for the service worker to control the page and to know the signed-in account. */
export async function waitForOfflineReady(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const meta = await caches.open("jotty-meta")
        return !!(await meta.match("/__jotty_user_key"))
      }),
    )
    .toBe(true)
}

/** Reloads until the current URL has been stored in the per-account page cache. */
export async function waitForPageCached(page: Page) {
  await expect
    .poll(async () => {
      await page.reload()
      return page.evaluate(async (url) => {
        for (const name of await caches.keys()) {
          if (!name.startsWith("jotty-pages-v1-")) continue
          const cache = await caches.open(name)
          if (await cache.match(url)) return true
        }
        return false
      }, page.url())
    }, { intervals: [500, 1000, 1000] })
    .toBe(true)
}

export function cacheNames(page: Page): Promise<string[]> {
  return page.evaluate(() => caches.keys())
}

/** Waits until the offline snapshot store holds a copy of the task. */
export async function waitForTaskSnapshot(page: Page, taskId: number) {
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          new Promise<boolean>((resolve) => {
            const open = indexedDB.open("jotty-offline")
            open.onerror = () => resolve(false)
            open.onsuccess = () => {
              const db = open.result
              if (!db.objectStoreNames.contains("tasks")) {
                db.close()
                resolve(false)
                return
              }
              const request = db.transaction("tasks", "readonly").objectStore("tasks").get(id)
              request.onsuccess = () => {
                db.close()
                resolve(!!request.result)
              }
              request.onerror = () => {
                db.close()
                resolve(false)
              }
            }
          }),
        taskId,
      ),
    )
    .toBe(true)
}
