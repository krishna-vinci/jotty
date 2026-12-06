import { Api, daysBetween } from "./support/api"
import { expect, seededFile, test, toast } from "./support/fixtures"

const seed = seededFile({ each: true })

const VIEWS = ["list", "table", "gantt", "kanban"] as const

test.describe("project views", () => {
  test("switching views updates ?view= and survives reload", async ({ page }) => {
    const projectId = seed().owner.projects["E2E Project"]
    await page.goto(`/projects/${projectId}`)
    for (const view of VIEWS) {
      const label = view[0].toUpperCase() + view.slice(1)
      await page.getByRole("tab", { name: label }).click()
      await expect(page).toHaveURL(new RegExp(`[?&]view=${view}`))
      await expect(page.getByRole("tab", { name: label })).toHaveAttribute("aria-selected", "true")
      await page.reload()
      await expect(page).toHaveURL(new RegExp(`[?&]view=${view}`))
      await expect(page.getByRole("tab", { name: label })).toHaveAttribute("aria-selected", "true")
    }
    // Without the query parameter the last choice is restored from storage.
    await page.goto(`/projects/${projectId}`)
    await expect(page).toHaveURL(/[?&]view=kanban/)
  })

  test("project badge: none on a project page, real names on overview", async ({ page }) => {
    const { projects } = seed().owner
    await page.goto(`/projects/${projects["E2E Project"]}?view=list`)
    await expect(page.getByText("Buy groceries", { exact: true })).toBeVisible()
    await expect(page.getByRole("tabpanel").getByText("Inbox")).toHaveCount(0)
    await expect(page.getByRole("tabpanel").getByText("E2E Project")).toHaveCount(0)

    await page.goto(`/projects/${projects["Inbox"]}?view=list`)
    await expect(page.getByText("Inbox note alpha", { exact: true })).toBeVisible()
    await expect(page.getByRole("tabpanel").getByText("Inbox", { exact: true })).toHaveCount(0)

    await page.goto("/overview")
    const row = (title: string) => page.locator('div[role="button"][tabindex="0"]').filter({ hasText: title })
    await expect(row("Buy groceries").getByText("E2E Project", { exact: true })).toBeVisible()
    await expect(row("Inbox note alpha").getByText("Inbox", { exact: true })).toBeVisible()
  })

  test("table: column toggle, sort and pagination", async ({ page }) => {
    const projectId = seed().owner.projects["E2E Project"]
    await page.goto(`/projects/${projectId}?view=table`)
    const header = (name: string) => page.getByRole("columnheader", { name })

    await expect(header("Due")).toBeVisible()
    await page.getByRole("button", { name: "Columns" }).click()
    await page.getByRole("checkbox", { name: "Show Due column" }).click()
    await page.keyboard.press("Escape")
    await expect(header("Due")).toHaveCount(0)
    await page.reload()
    await expect(header("Title")).toBeVisible()
    await expect(header("Due")).toHaveCount(0)

    await header("Title").getByRole("button").click()
    const firstTitle = page.locator("tbody tr").first().getByRole("button").first()
    await expect(firstTitle).toHaveText("Archive old invoices")
    await header("Title").getByRole("button").click()
    await expect(firstTitle).toHaveText("Write quarterly report")
  })

  test("table: pagination appears beyond one page", async ({ page }) => {
    const projectId = seed().owner.projects["Bulk Pages"]
    await page.goto(`/projects/${projectId}?view=table`)
    const panel = page.getByRole("tabpanel")
    await expect(panel.getByText("Page 1 of 2")).toBeVisible()
    await panel.getByRole("button", { name: "Next page" }).click()
    await expect(panel.getByText("Page 2 of 2")).toBeVisible()
    await expect(panel.getByRole("button", { name: "Next page" })).toBeDisabled()
    await panel.getByRole("button", { name: "Previous page" }).click()
    await expect(panel.getByText("Page 1 of 2")).toBeVisible()
  })

  test("gantt: dragging a bar moves its dates", async ({ page }) => {
    const { tasks, projects } = seed().owner
    const taskId = tasks["Write quarterly report"]
    const api = await Api.as("owner")
    const before = await api.task(taskId)

    await page.goto(`/projects/${projects["E2E Project"]}?view=gantt`)
    const bar = page.getByRole("button", { name: /^Write quarterly report, \d{4}-\d{2}-\d{2} to / })
    await expect(bar).toBeVisible()
    await bar.scrollIntoViewIfNeeded()
    const box = await bar.boundingBox()
    if (!box) throw new Error("Gantt bar has no box")
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    // 36px per day: two days to the right.
    for (let step = 1; step <= 8; step += 1) await page.mouse.move(x + (72 * step) / 8, y)
    await page.mouse.up()

    await expect(toast(page, "Task rescheduled")).toBeVisible()
    await expect
      .poll(async () => daysBetween(before.start_date, (await api.task(taskId)).start_date))
      .toBe(2)
    const after = await api.task(taskId)
    expect(daysBetween(before.end_date, after.end_date)).toBe(2)
    await api.dispose()
  })

  test("kanban: dragging a card to Done completes it, columns reorder", async ({ page }) => {
    const { tasks, projects } = seed().owner
    const projectId = projects["E2E Project"]
    const taskId = tasks["Buy groceries"]
    const api = await Api.as("owner")

    await page.goto(`/projects/${projectId}?view=kanban`)
    const todo = page.getByRole("region", { name: "To Do column" })
    const done = page.getByRole("region", { name: "Done column" })
    await expect(todo).toBeVisible()
    const card = todo.getByText("Buy groceries", { exact: true })
    await expect(card).toBeVisible()

    const from = await card.boundingBox()
    const to = await done.boundingBox()
    if (!from || !to) throw new Error("Kanban boxes missing")
    const startX = from.x + from.width / 2
    const startY = from.y + from.height / 2
    const endX = to.x + to.width / 2
    const endY = to.y + 120
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    for (let step = 1; step <= 20; step += 1) {
      await page.mouse.move(startX + ((endX - startX) * step) / 20, startY + ((endY - startY) * step) / 20)
    }
    await page.mouse.up()

    await expect.poll(async () => (await api.task(taskId)).status).toBe("completed")
    await expect(done.getByText("Buy groceries", { exact: true })).toBeVisible()

    // Column reorder: drag the "Doing" handle to the left of "To Do".
    const buckets = async () =>
      (await api.get<{ id: number; title: string; position: number }[]>(`/projects/${projectId}/buckets`)).map(
        (bucket) => bucket.title,
      )
    expect(await buckets()).toEqual(["To Do", "Doing", "Done"])
    const handle = page.getByRole("button", { name: "Drag column Doing" })
    const target = await page.getByRole("region", { name: "To Do column" }).boundingBox()
    const grip = await handle.boundingBox()
    if (!target || !grip) throw new Error("Column boxes missing")
    const gx = grip.x + grip.width / 2
    const gy = grip.y + grip.height / 2
    await page.mouse.move(gx, gy)
    await page.mouse.down()
    for (let step = 1; step <= 20; step += 1) {
      await page.mouse.move(gx + ((target.x + 40 - gx) * step) / 20, gy)
    }
    await page.mouse.up()
    await expect.poll(buckets).toEqual(["Doing", "To Do", "Done"])
    await api.dispose()
  })
})
