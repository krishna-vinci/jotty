import type { Page } from "@playwright/test"

import { expect, seededFile, test } from "./support/fixtures"

const seed = seededFile()

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
    bodyScroll: document.body.scrollWidth,
  }))
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client)
  expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.client)
}

async function expectInsideViewport(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox()
  const viewport = page.viewportSize()
  if (!box || !viewport) throw new Error("Missing box or viewport")
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 0.5)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 0.5)
}

test.describe("mobile layout (375px)", () => {
  test("overview does not scroll horizontally", async ({ page }) => {
    await page.goto("/overview")
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible()
    await expectNoHorizontalScroll(page)
  })

  for (const view of ["list", "table", "kanban"] as const) {
    test(`project ${view} view does not scroll horizontally`, async ({ page }) => {
      await page.goto(`/projects/${seed().owner.projects["E2E Project"]}?view=${view}`)
      await expect(page.getByRole("heading", { level: 1, name: "E2E Project" })).toBeVisible()
      if (view === "kanban") await expect(page.getByRole("region", { name: "To Do column" })).toBeVisible()
      else await expect(page.getByText("Write quarterly report", { exact: true })).toBeVisible()
      await expectNoHorizontalScroll(page)
    })
  }

  test("trash does not scroll horizontally", async ({ page, ownerApi }) => {
    await ownerApi.send("post", "/tasks/bulk", {
      task_ids: [seed().owner.tasks["Water the plants"]],
      action: "delete",
    })
    await page.goto("/settings/trash")
    await expect(page.getByText("Water the plants")).toBeVisible()
    await expectNoHorizontalScroll(page)
  })

  test("palette and bell fit the viewport", async ({ page }) => {
    await page.goto("/overview")
    await page.getByRole("button", { name: "Search (Ctrl+K)" }).click()
    await expect(page.getByRole("combobox", { name: "Search tasks, projects and actions" })).toBeVisible()
    await expectInsideViewport(page, '[data-command-palette="true"]')
    await page.keyboard.press("Escape")

    await page.getByRole("button", { name: /^Notifications/ }).click()
    await expect(page.locator('[data-slot="popover-content"]')).toBeVisible()
    await expectInsideViewport(page, '[data-slot="popover-content"]')
    await expectNoHorizontalScroll(page)
  })

  test("assistant keeps the composer visible without horizontal scroll", async ({ page }) => {
    await page.goto("/chat")
    await expect(page.getByRole("heading", { level: 1, name: "Assistant" })).toBeVisible()
    await expectNoHorizontalScroll(page)
    await expectInsideViewport(page, 'textarea[aria-label="Message the assistant"]')

    const composer = page.getByRole("textbox", { name: "Message the assistant" })
    await composer.fill("a fairly long message that should wrap inside the composer instead of pushing the page sideways at this width")
    await composer.press("Enter")
    await expect(page.locator('[data-message-role="assistant"]').first()).toBeVisible()
    await expectNoHorizontalScroll(page)
    await expectInsideViewport(page, 'textarea[aria-label="Message the assistant"]')
  })
})
