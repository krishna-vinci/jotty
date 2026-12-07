import { Api } from "./support/api"
import { clickToastAction, expect, seededFile, test, toast } from "./support/fixtures"

const seed = seededFile({ each: true })

test.describe("project filters and saved filters", () => {
  test("search, hide done, priority and labels narrow the list", async ({ page }) => {
    await page.goto(`/projects/${seed().owner.projects["E2E Project"]}?view=list`)
    await expect(page.getByText("Buy groceries", { exact: true })).toBeVisible()
    // Completed tasks sit in a collapsed section.
    await expect(page.getByText("Archive old invoices", { exact: true })).toHaveCount(0)

    await page.getByRole("button", { name: /^Filters/ }).click()
    await page.getByLabel("Search tasks").fill("report")
    await expect(page.getByText("Write quarterly report", { exact: true })).toBeVisible()
    await expect(page.getByText("Buy groceries", { exact: true })).toHaveCount(0)
    await page.getByLabel("Search tasks").fill("")

    await page.keyboard.press("Escape")
    await page.getByRole("button", { name: "Completed (2)" }).click()
    await expect(page.getByText("Archive old invoices", { exact: true })).toBeVisible()
    await expect(page.getByText("Buy groceries", { exact: true })).toBeVisible()
    await page.getByRole("button", { name: /^Filters/ }).click()

    await page.getByRole("button", { name: "5", exact: true }).click()
    await expect(page.getByText("Review pull requests", { exact: true })).toBeVisible()
    await expect(page.getByText("Buy groceries", { exact: true })).toHaveCount(0)
    await page.getByRole("button", { name: "Any", exact: true }).click()

    await page.getByRole("button", { name: "Urgent", exact: true }).click()
    await expect(page.getByText("Fix login bug", { exact: true })).toBeVisible()
    await expect(page.getByText("Review pull requests", { exact: true })).toBeVisible()
    await expect(page.getByText("Buy groceries", { exact: true })).toHaveCount(0)
    await expect(page.getByText("Write quarterly report", { exact: true })).toHaveCount(0)
  })

  test("save as filter, open, rename and delete", async ({ page }) => {
    const api = await Api.as("owner")
    await page.goto(`/projects/${seed().owner.projects["E2E Project"]}?view=list`)
    await page.getByRole("button", { name: /^Filters/ }).click()
    await page.getByLabel("Search tasks").fill("report")
    await page.getByRole("button", { name: "Save as filter" }).click()
    await page.getByLabel("Filter title").fill("E2E saved filter")
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()

    await clickToastAction(page, /Saved filter E2E saved filter/, "Open")
    await expect(page).toHaveURL(/\/filters\/\d+$/)
    const filterId = Number(page.url().split("/").pop())
    await expect(page.getByRole("heading", { level: 1, name: "E2E saved filter" })).toBeVisible()
    await expect(page.getByText("Write quarterly report", { exact: true })).toBeVisible()
    await expect(page.getByText("Buy groceries", { exact: true })).toHaveCount(0)
    await expect(page.getByRole("link", { name: "E2E saved filter" })).toBeVisible()
    // The default choice (completed tasks hidden) is saved with the filter.
    await expect(page.getByRole("list", { name: "Filter criteria" })).toContainText("Hiding done tasks")

    await page.getByRole("button", { name: "Rename filter" }).click()
    const rename = page.getByLabel("Filter title")
    await rename.fill("E2E renamed filter")
    await rename.press("Enter")
    await expect(page.getByRole("heading", { level: 1, name: "E2E renamed filter" })).toBeVisible()
    await expect
      .poll(async () => (await api.get<{ title: string }[]>("/filters")).map((item) => item.title))
      .toEqual(["E2E renamed filter"])

    await page.getByRole("button", { name: "Delete", exact: true }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Delete filter" }).click()
    await expect(toast(page, "Filter deleted")).toBeVisible()
    await expect(page).toHaveURL(/\/overview$/)
    await expect.poll(async () => (await api.get<unknown[]>("/filters")).length).toBe(0)

    await page.goto(`/filters/${filterId}`)
    await expect(page.getByRole("heading", { name: "Filter not found" })).toBeVisible()
    await api.dispose()
  })
})
