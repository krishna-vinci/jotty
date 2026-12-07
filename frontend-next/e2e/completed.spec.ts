import type { Page } from "@playwright/test"

import { Api } from "./support/api"
import { clickToastAction, expect, seededFile, test, toast } from "./support/fixtures"

const seed = seededFile({ each: true })

const rowOf = (page: Page, title: string) =>
  page.locator('div[role="button"][tabindex="0"]').filter({ hasText: title }).first()

const DONE = ["Archive old invoices", "Submit expense report"]

test.describe("completed tasks", () => {
  test("project list: collapsed section, remembered, completing moves a task at once", async ({ page }) => {
    const api = await Api.as("owner")
    const { projects, tasks } = seed().owner
    await page.goto(`/projects/${projects["E2E Project"]}?view=list`)

    const section = page.getByRole("button", { name: "Completed (2)" })
    await expect(section).toHaveAttribute("aria-expanded", "false")
    for (const title of DONE) await expect(page.getByText(title, { exact: true })).toHaveCount(0)

    await section.click()
    await expect(section).toHaveAttribute("aria-expanded", "true")
    for (const title of DONE) await expect(page.getByText(title, { exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByRole("button", { name: "Completed (2)" })).toHaveAttribute("aria-expanded", "true")

    await rowOf(page, "Buy groceries").getByRole("checkbox", { name: "Mark done" }).click()
    await expect(page.getByRole("button", { name: "Completed (3)" })).toBeVisible()
    await expect(toast(page, "Task completed")).toBeVisible()
    await clickToastAction(page, "Task completed", "Undo")
    await expect(page.getByRole("button", { name: "Completed (2)" })).toBeVisible()
    await expect.poll(async () => (await api.task(tasks["Buy groceries"])).status).toBe("pending")
    await api.dispose()
  })

  test("overview counts open tasks and keeps completed ones in the section", async ({ page }) => {
    const api = await Api.as("owner")
    const open = (await api.get<{ status: string }[]>("/tasks")).filter((task) => task.status !== "completed").length
    await api.dispose()
    await page.goto("/overview")
    await expect(page.getByText(`${open} tasks`, { exact: true })).toBeVisible()
    await expect(page.getByRole("button", { name: /^Completed \(\d+\)$/ })).toHaveAttribute("aria-expanded", "false")
    await expect(page.getByText("Submit expense report", { exact: true })).toHaveCount(0)
    await page.getByRole("button", { name: /^Completed \(\d+\)$/ }).click()
    await expect(page.getByText("Submit expense report", { exact: true })).toBeVisible()
  })

  test("table: completed hidden by default, one shared control, default is not a filter", async ({ page }) => {
    await page.goto(`/projects/${seed().owner.projects["E2E Project"]}?view=table`)
    const panel = page.getByRole("tabpanel")
    const filters = page.getByRole("button", { name: /^Filters/ })
    await expect(panel.getByText("Buy groceries", { exact: true })).toBeVisible()
    await expect(panel.getByText("Archive old invoices", { exact: true })).toHaveCount(0)
    await expect(filters).toHaveAccessibleName("Filters")

    const control = panel.getByRole("checkbox", { name: "Show completed (2)" })
    await control.click()
    await expect(panel.getByText("Archive old invoices", { exact: true })).toBeVisible()
    await expect(filters).toHaveAccessibleName("Filters 1")

    // The popover checkbox is the same state, not a second toggle.
    await filters.click()
    await expect(page.getByRole("checkbox", { name: "Show completed tasks" })).toBeChecked()
    await page.getByRole("checkbox", { name: "Show completed tasks" }).click()
    await page.keyboard.press("Escape")
    await expect(panel.getByText("Archive old invoices", { exact: true })).toHaveCount(0)
    await expect(control).not.toBeChecked()
  })

  test("table: the count follows the other filters and the control stays with only completed results", async ({ page }) => {
    await page.goto(`/projects/${seed().owner.projects["E2E Project"]}?view=table`)
    const panel = page.getByRole("tabpanel")
    await page.getByRole("button", { name: /^Filters/ }).click()
    await page.getByLabel("Search tasks").fill("invoices")
    await page.keyboard.press("Escape")
    await expect(panel.getByRole("checkbox", { name: "Show completed (1)" })).toBeVisible()
    await expect(panel.getByText("No open tasks. Show completed to see 1.")).toBeVisible()
  })

  test("saved filter without show_done drops a task as soon as it is completed", async ({ page }) => {
    const api = await Api.as("owner")
    const { projects } = seed().owner
    const created = await api.send<{ id: number }>("post", "/filters", {
      title: "Open only",
      filters: { show_done: false, project_ids: [projects["E2E Project"]] },
    })
    await page.goto(`/filters/${created.id}`)
    await expect(rowOf(page, "Buy groceries")).toBeVisible()
    await expect(page.getByText("Archive old invoices", { exact: true })).toHaveCount(0)
    await expect(page.getByRole("button", { name: /^Completed/ })).toHaveCount(0)

    await rowOf(page, "Buy groceries").getByRole("checkbox", { name: "Mark done" }).click()
    await expect(page.getByText("Buy groceries", { exact: true })).toHaveCount(0)
    await expect(toast(page, "Task completed")).toBeVisible()
    await api.dispose()
  })

  test("kanban: a long done column shows its last ten cards and Show more", async ({ page }) => {
    const api = await Api.as("owner")
    const projectId = seed().owner.projects["E2E Project"]
    const buckets = await api.get<{ id: number; title: string; is_done: boolean }[]>(`/projects/${projectId}/buckets`)
    const done = buckets.find((bucket) => bucket.is_done)
    if (!done) throw new Error("No done bucket")
    for (let number = 1; number <= 12; number += 1) {
      const created = await api.send<{ id: number }>("post", "/tasks", { content: `Done card ${number}`, project_id: projectId })
      await api.send("post", `/tasks/${created.id}/move`, { bucket_id: done.id, position: 10_000 + number })
    }
    const total = (await api.tasks(projectId)).filter((task) => task.bucket_id === done.id).length
    expect(total).toBeGreaterThan(10)

    await page.goto(`/projects/${projectId}?view=kanban`)
    const column = page.getByRole("region", { name: `${done.title} column` })
    await expect(column.getByText(String(total), { exact: true })).toBeVisible()
    await expect(column.getByText(/^Done card /)).toHaveCount(10)
    // The last cards in position order are the ones shown.
    await expect(column.getByText("Done card 12", { exact: true })).toBeVisible()
    await expect(column.getByText("Done card 1", { exact: true })).toHaveCount(0)

    await column.getByRole("button", { name: `Show ${total - 10} more` }).click()
    await expect(column.getByText(/^Done card /)).toHaveCount(12)
    await api.dispose()
  })
})
