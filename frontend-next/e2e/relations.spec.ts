import type { Page } from "@playwright/test"

import { Api } from "./support/api"
import { expect, seededFile, test, toast } from "./support/fixtures"

const seed = seededFile({ each: true })

const rowOf = (page: Page, title: string) =>
  page.locator('div[role="button"][tabindex="0"]').filter({ hasText: title }).first()

const dialog = (page: Page) => page.getByRole("dialog")
const relations = (page: Page) => dialog(page).getByRole("region", { name: "Relations" })

async function openTask(page: Page, title: string) {
  await page.getByText(title, { exact: true }).first().click()
  await expect(dialog(page)).toBeVisible()
  await expect(relations(page)).toBeVisible()
}

async function closeDialog(page: Page) {
  await dialog(page).getByRole("button", { name: "Cancel" }).click()
  await expect(dialog(page)).toBeHidden()
}

async function pickRelatedTask(page: Page, trigger: string, query: string, title: string) {
  await relations(page).getByRole("button", { name: trigger, exact: true }).click()
  await page.getByLabel("Search tasks").last().fill(query)
  await page.getByRole("option", { name: new RegExp(title) }).click()
}

test.describe("task relations", () => {
  test("add a subtask from the task sheet and see progress and nesting in List", async ({ page }) => {
    await page.goto(`/projects/${seed().owner.projects["E2E Project"]}?view=list`)
    await openTask(page, "Buy groceries")

    await relations(page).getByLabel("Add subtask").fill("Pick up milk")
    await relations(page).getByRole("button", { name: "Add", exact: true }).click()
    await expect(relations(page).getByRole("button", { name: "Pick up milk", exact: true })).toBeVisible()
    await expect(dialog(page).getByRole("progressbar", { name: "Subtask progress" })).toHaveAttribute("aria-valuenow", "0")
    await closeDialog(page)

    await expect(page.getByLabel("0 of 1 subtasks done")).toBeVisible()
    const parent = await page.getByText("Buy groceries", { exact: true }).boundingBox()
    const child = await page.getByText("Pick up milk", { exact: true }).boundingBox()
    if (!parent || !child) throw new Error("Rows not rendered")
    expect(child.x).toBeGreaterThan(parent.x + 10)

    await rowOf(page, "Pick up milk").getByRole("checkbox", { name: "Mark done" }).click()
    await expect(page.getByLabel("1 of 1 subtasks done")).toBeVisible()

    await page.getByRole("button", { name: "Collapse subtasks of Buy groceries" }).click()
    await expect(page.getByText("Pick up milk", { exact: true })).toHaveCount(0)
  })

  test("link an existing task as a subtask via search", async ({ page }) => {
    await page.goto(`/projects/${seed().owner.projects["E2E Project"]}?view=list`)
    await openTask(page, "Plan team offsite")

    await pickRelatedTask(page, "Link existing", "Update resume", "Update resume")
    await expect(relations(page).getByRole("button", { name: "Update resume", exact: true })).toBeVisible()
    await closeDialog(page)

    await expect(page.getByLabel("0 of 1 subtasks done")).toBeVisible()
    const parent = await page.getByText("Plan team offsite", { exact: true }).boundingBox()
    const child = await page.getByText("Update resume", { exact: true }).boundingBox()
    if (!parent || !child) throw new Error("Rows not rendered")
    expect(child.x).toBeGreaterThan(parent.x + 10)
  })

  test("a blocks relation shows the Blocked badge in List, Table and Kanban and can be removed", async ({ page }) => {
    const projectId = seed().owner.projects["E2E Project"]
    await page.goto(`/projects/${projectId}?view=list`)
    await openTask(page, "Fix login bug")
    await pickRelatedTask(page, "Add relation", "Water the plants", "Water the plants")
    await expect(relations(page).getByText("Blocks", { exact: true })).toBeVisible()
    await expect(relations(page).getByRole("button", { name: "Water the plants", exact: true })).toBeVisible()
    await closeDialog(page)

    // Only the blocked task carries the badge.
    await expect(rowOf(page, "Water the plants").getByText("Blocked", { exact: true })).toBeVisible()
    await expect(rowOf(page, "Fix login bug").getByText("Blocked", { exact: true })).toHaveCount(0)

    await page.getByRole("tab", { name: "Table" }).click()
    const tableRow = page.locator("tbody tr").filter({ hasText: "Water the plants" })
    await expect(tableRow.getByText("Blocked", { exact: true })).toBeVisible()

    await page.getByRole("tab", { name: "Kanban" }).click()
    const card = page.locator('[aria-roledescription="sortable"]').filter({ hasText: "Water the plants" })
    await expect(card.getByText("Blocked", { exact: true })).toBeVisible()

    // Remove the relation from the blocked task's sheet.
    await card.click()
    await expect(relations(page).getByText("Blocked by", { exact: true })).toBeVisible()
    await relations(page).getByRole("button", { name: "Remove relation with Fix login bug", exact: true }).click()
    await expect(relations(page).getByText("No blocking or related tasks.")).toBeVisible()
    await closeDialog(page)
    await expect(card.getByText("Blocked", { exact: true })).toHaveCount(0)

    await page.getByRole("tab", { name: "List" }).click()
    await expect(rowOf(page, "Water the plants").getByText("Blocked", { exact: true })).toHaveCount(0)
  })

  test("a relation cycle is rejected with the server error", async ({ page }) => {
    const api = await Api.as("owner")
    const { projects, tasks } = seed().owner
    const a = tasks["Fix login bug"]
    const b = tasks["Write quarterly report"]
    const c = tasks["Review pull requests"]
    await api.send("post", `/tasks/${a}/relations`, { other_task_id: b, kind: "blocks" })
    await api.send("post", `/tasks/${b}/relations`, { other_task_id: c, kind: "blocks" })

    await page.goto(`/projects/${projects["E2E Project"]}?view=list`)
    await openTask(page, "Review pull requests")
    // c blocks a would close the loop a -> b -> c -> a.
    await pickRelatedTask(page, "Add relation", "Fix login", "Fix login bug")
    await expect(toast(page, "Relation would create a cycle")).toBeVisible()
    await expect(relations(page).getByRole("button", { name: "Fix login bug", exact: true })).toHaveCount(0)
    await api.dispose()
  })

  test("Gantt draws a dependency arrow between two dated tasks", async ({ page }) => {
    const projectId = seed().owner.projects["E2E Project"]
    const arrows = page.locator("svg:has(marker#gantt-arrow) path[marker-end]")
    await page.goto(`/projects/${projectId}?view=gantt`)
    await expect(page.getByRole("button", { name: /^Fix login bug, \d{4}/ })).toBeVisible()
    await expect(page.getByRole("button", { name: /^Write quarterly report, \d{4}/ })).toBeVisible()
    await expect(arrows).toHaveCount(0)

    await page.getByRole("button", { name: "Fix login bug", exact: true }).click()
    await expect(relations(page)).toBeVisible()
    await pickRelatedTask(page, "Add relation", "Write quarterly", "Write quarterly report")
    await expect(relations(page).getByRole("button", { name: "Write quarterly report", exact: true })).toBeVisible()
    await closeDialog(page)

    await expect(arrows).toHaveCount(1)
    await expect(arrows.first()).toHaveAttribute("d", /^M /)

    await page.getByRole("button", { name: "Fix login bug", exact: true }).click()
    await relations(page).getByRole("button", { name: "Remove relation with Write quarterly report", exact: true }).click()
    await expect(relations(page).getByText("No blocking or related tasks.")).toBeVisible()
    await closeDialog(page)
    await expect(arrows).toHaveCount(0)
  })
})
