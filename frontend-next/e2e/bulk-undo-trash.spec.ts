import type { Page } from "@playwright/test"

import { Api } from "./support/api"
import { clickToastAction, expect, seededFile, test, toast } from "./support/fixtures"

const seed = seededFile({ each: true })

const rows = (page: Page) =>
  page
    .locator('div[role="button"][tabindex="0"]')
    .filter({ has: page.getByRole("checkbox", { name: "Select task" }) })

async function hideDone(page: Page) {
  await page.getByRole("button", { name: /^Filters/ }).click()
  await page.getByRole("checkbox", { name: "Show done tasks" }).click()
  await page.keyboard.press("Escape")
}

/** Selects the first row, then shift-clicks the third, and returns their titles. */
async function selectRange(page: Page): Promise<string[]> {
  await expect(rows(page)).not.toHaveCount(0)
  const titles = await rows(page).locator("span.truncate").allTextContents()
  const picked = titles.slice(0, 3)
  await rows(page).nth(0).getByRole("checkbox", { name: "Select task" }).click()
  await rows(page).nth(2).getByRole("checkbox", { name: "Select task" }).click({ modifiers: ["Shift"] })
  await expect(page.getByRole("toolbar", { name: "Bulk actions" }).getByText("3 selected")).toBeVisible()
  return picked
}

test.describe("bulk actions, undo and trash", () => {
  test("bulk complete then undo restores the tasks", async ({ page }) => {
    const api = await Api.as("owner")
    const { projects, tasks } = seed().owner
    await page.goto(`/projects/${projects["E2E Project"]}?view=list`)
    await hideDone(page)
    const picked = await selectRange(page)

    await page.getByRole("toolbar", { name: "Bulk actions" }).getByRole("button", { name: "Complete" }).click()
    await expect(toast(page, "3 tasks completed")).toBeVisible()
    for (const title of picked) {
      await expect.poll(async () => (await api.task(tasks[title])).status).toBe("completed")
    }

    await clickToastAction(page, "3 tasks completed", "Undo")
    for (const title of picked) {
      await expect.poll(async () => (await api.task(tasks[title])).status).toBe("pending")
    }
    await api.dispose()
  })

  test("bulk delete, then restore, delete forever and empty trash", async ({ page }) => {
    const api = await Api.as("owner")
    const { projects, tasks } = seed().owner
    await page.goto(`/projects/${projects["E2E Project"]}?view=list`)
    await hideDone(page)
    const [first, second, third] = await selectRange(page)

    await page.getByRole("toolbar", { name: "Bulk actions" }).getByRole("button", { name: "Delete", exact: true }).click()
    await expect(toast(page, "3 tasks deleted")).toBeVisible()
    await expect.poll(async () => (await api.trash()).length).toBe(3)

    await page.getByRole("link", { name: "Settings" }).first().click()
    await page.getByRole("link", { name: "Trash" }).click()
    await expect(page).toHaveURL(/\/settings\/trash$/)
    const item = (title: string) => page.locator("li").filter({ hasText: title })
    for (const title of [first, second, third]) await expect(item(title)).toBeVisible()

    await item(first).getByRole("button", { name: "Restore" }).click()
    await expect(toast(page, "Task restored")).toBeVisible()
    await expect(item(first)).toHaveCount(0)
    await expect.poll(async () => (await api.task(tasks[first])).deleted_at ?? null).toBeNull()

    await item(second).getByRole("button", { name: "Delete forever" }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Delete forever" }).click()
    await expect(toast(page, "Task deleted permanently")).toBeVisible()
    await expect(item(second)).toHaveCount(0)
    await expect.poll(async () => (await api.trash()).map((task) => task.content)).toEqual([third])

    await page.getByRole("button", { name: "Empty trash" }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Empty trash" }).click()
    await expect(page.getByText("Trash is empty")).toBeVisible()
    await expect.poll(async () => (await api.trash()).length).toBe(0)
    await api.dispose()
  })

  test("complete with undo on overview", async ({ page }) => {
    const api = await Api.as("owner")
    const taskId = seed().owner.tasks["Buy groceries"]
    await page.goto("/overview")
    const row = page.locator('div[role="button"][tabindex="0"]').filter({ hasText: "Buy groceries" })
    await row.getByRole("checkbox", { name: "Mark done" }).click()
    await expect(toast(page, "Task completed")).toBeVisible()
    await expect.poll(async () => (await api.task(taskId)).status).toBe("completed")

    await clickToastAction(page, "Task completed", "Undo")
    await expect.poll(async () => (await api.task(taskId)).status).toBe("pending")
    await api.dispose()
  })
})
