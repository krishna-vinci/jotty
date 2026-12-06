import { Api } from "./support/api"
import { expect, seededFile, test, toast } from "./support/fixtures"
import { waitForOfflineReady, waitForPageCached } from "./support/offline"

const seed = seededFile({ each: true })

function banner(page: import("@playwright/test").Page) {
  return page.getByRole("status")
}

test.describe("offline (production build only)", () => {
  test("queues changes offline, renders from cache, then syncs", async ({ page, context }) => {
    const api = await Api.as("owner")
    const { projects, tasks } = seed().owner
    const projectId = projects["E2E Project"]
    await page.goto(`/projects/${projectId}?view=list`)
    await expect(page.getByRole("heading", { level: 1, name: "E2E Project" })).toBeVisible()
    await waitForOfflineReady(page)
    await waitForPageCached(page)

    await context.setOffline(true)
    const row = page.locator('div[role="button"][tabindex="0"]').filter({ hasText: "Buy groceries" })
    await row.getByRole("checkbox", { name: "Mark done" }).click()
    await expect(toast(page, "Task completed")).toBeVisible()

    const input = page.locator("[data-task-input]")
    await input.fill("Created while offline")
    await input.press("Enter")
    await expect(banner(page)).toContainText(/Offline\. 2 changes will sync when you reconnect\./)

    await page.reload()
    await expect(page.getByRole("heading", { level: 1, name: "E2E Project" })).toBeVisible()
    await expect(banner(page)).toContainText(/Offline\. 2 changes/)

    await context.setOffline(false)
    await expect(banner(page)).not.toContainText(/change/)
    await expect.poll(async () => (await api.task(tasks["Buy groceries"])).status).toBe("completed")
    await expect
      .poll(async () => (await api.tasks(projectId)).map((task) => task.content))
      .toContain("Created while offline")
    await api.dispose()
  })

  test("a conflicting server edit skips the queued change with a toast", async ({ page, context }) => {
    const api = await Api.as("owner")
    const { projects, tasks } = seed().owner
    const projectId = projects["E2E Project"]
    const taskId = tasks["Water the plants"]

    // Loading the board fetches tasks through the API client, which snapshots updated_at for preconditions.
    await page.goto(`/projects/${projectId}?view=kanban`)
    await expect(page.getByRole("region", { name: "To Do column" })).toBeVisible()
    await expect(page.getByText("Water the plants", { exact: true })).toBeVisible()
    await page.getByRole("tab", { name: "List" }).click()
    await expect(page.getByRole("tab", { name: "List" })).toHaveAttribute("aria-selected", "true")
    await waitForOfflineReady(page)

    // The server compares updated_at at one-second precision, so the later edit must land in a newer second.
    const snapshot = await api.task(taskId)
    await expect.poll(() => Date.now() - Date.parse(`${snapshot.updated_at}Z`)).toBeGreaterThan(2000)

    await context.setOffline(true)
    const row = page.locator('div[role="button"][tabindex="0"]').filter({ hasText: "Water the plants" })
    await row.getByRole("checkbox", { name: "Mark done" }).click()
    await expect(banner(page)).toContainText(/Offline\. 1 change will sync/)

    // The same task changes on the server while the browser is offline.
    await api.send("patch", `/tasks/${taskId}`, { priority: 5 })

    await context.setOffline(false)
    await expect(toast(page, 'A change to "Water the plants" was skipped because it was edited elsewhere')).toBeVisible()
    const task = await api.task(taskId)
    expect(task.status).toBe("pending")
    expect(task.priority).toBe(5)
    await api.dispose()
  })
})
