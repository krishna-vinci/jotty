import { expect, seededFile, test } from "./support/fixtures"

seededFile()

test.describe("ui basics", () => {
  test("overview has a heading and no subtitle", async ({ page }) => {
    await page.goto("/overview")
    const heading = page.getByRole("heading", { level: 1, name: "Overview" })
    await expect(heading).toBeVisible()
    await expect(page.locator("h1 ~ p")).toHaveCount(0)
    await expect(page.locator("h1 + *")).not.toHaveText(/\w{3,}.*\./)
  })

  test("AI Magic and brain dump are icon buttons with tooltips", async ({ page }) => {
    await page.goto("/overview")
    const magic = page.getByRole("button", { name: "AI Magic" })
    const dump = page.getByRole("button", { name: "Record Brain Dump" })
    await expect(magic).toBeVisible()
    await expect(dump).toBeVisible()
    // Icon-only: the visible text of both buttons is empty.
    await expect(magic).toHaveText("")
    await expect(dump).toHaveText("")

    // AI Magic is disabled until there is input; the call itself is never made.
    await expect(magic).toBeDisabled()
    await page.locator("[data-task-input]").fill("Draft something")
    await expect(magic).toBeEnabled()

    await dump.hover()
    await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText("Record Brain Dump")
    await magic.hover()
    await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText("AI Magic")
  })

  test("logo navigates to overview", async ({ page }) => {
    await page.goto("/upcoming")
    await page.getByRole("link", { name: "Jotty - go to overview" }).click()
    await expect(page).toHaveURL(/\/overview$/)
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible()
  })
})
