import { expect, seededFile, test } from "./support/fixtures"

const seed = seededFile()

async function openPalette(page: import("@playwright/test").Page) {
  await page.keyboard.press("Control+k")
  const input = page.getByRole("combobox", { name: "Search tasks, projects and actions" })
  await expect(input).toBeVisible()
  return input
}

test.describe("command palette", () => {
  test("Ctrl+K search finds a task and opens it", async ({ page }) => {
    await page.goto("/overview")
    await page.locator("h1").click()
    const input = await openPalette(page)
    await input.fill("dentist")
    const option = page.getByRole("option", { name: /Call dentist/ })
    await expect(option).toBeVisible()
    await option.click()
    await expect(page).toHaveURL(new RegExp(`/tasks/${seed().owner.tasks["Call dentist"]}$`))
  })

  test("actions navigate", async ({ page }) => {
    await page.goto("/overview")
    await page.locator("h1").click()
    let input = await openPalette(page)
    await page.getByRole("option", { name: "Go to Upcoming" }).click()
    await expect(page).toHaveURL(/\/upcoming$/)

    await page.getByRole("button", { name: "Search (Ctrl+K)" }).click()
    input = page.getByRole("combobox", { name: "Search tasks, projects and actions" })
    await input.fill("trash")
    // Wait for the debounced filter to leave "Go to Trash" as the only result.
    await expect(page.getByRole("option")).toHaveCount(1)
    await expect(page.getByRole("option", { name: "Go to Trash" })).toHaveAttribute("aria-selected", "true")
    await input.press("Enter")
    await expect(page).toHaveURL(/\/settings\/trash$/)

    await page.goto(`/projects/${seed().owner.projects["E2E Project"]}`)
    await page.locator("h1").click()
    input = await openPalette(page)
    await page.getByRole("option", { name: "Switch to Gantt view" }).click()
    await expect(page).toHaveURL(/[?&]view=gantt/)
  })
})

test.describe("notification bell", () => {
  test("shows the seeded unread count and clears after opening", async ({ page }) => {
    await page.goto("/overview")
    const bell = page.getByRole("button", { name: "Notifications, 3 unread" })
    await expect(bell).toBeVisible()
    await bell.click()
    const popover = page.locator('[data-slot="popover-content"]')
    await expect(popover.getByRole("link")).toHaveCount(3)
    await expect(popover.getByText("Write quarterly report")).toBeVisible()
    await expect(popover.getByText("Task Reminder Due").first()).toBeVisible()

    // The server marks everything seen shortly after the list opens.
    await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible()

    await page.getByRole("button", { name: "Notifications", exact: true }).click()
    await popover.getByRole("link", { name: /Write quarterly report/ }).click()
    await expect(page).toHaveURL(new RegExp(`/tasks/${seed().owner.tasks["Write quarterly report"]}$`))
  })
})
