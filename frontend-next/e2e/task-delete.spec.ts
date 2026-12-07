import { Api } from "./support/api"
import { clickToastAction, expect, seededFile, test, toast } from "./support/fixtures"

const seed = seededFile({ each: true })

test.describe("deleting a task", () => {
  test("task dialog: wide, delete button clear of the close button, delete and undo", async ({ page }) => {
    const api = await Api.as("owner")
    const { projects, tasks } = seed().owner
    const taskId = tasks["Buy groceries"]
    await page.goto(`/projects/${projects["E2E Project"]}?view=list`)
    await page.getByText("Buy groceries", { exact: true }).first().click()
    const dialog = page.getByRole("dialog")
    await expect(dialog).toBeVisible()

    const box = await dialog.boundingBox()
    expect(box?.width ?? 0).toBeGreaterThan(600)

    const trash = dialog.getByRole("button", { name: "Delete task" })
    await expect(trash).toHaveAttribute("title", "Delete task")
    const close = dialog.getByRole("button", { name: "Close" })
    const a = await trash.boundingBox()
    const b = await close.boundingBox()
    if (!a || !b) throw new Error("Buttons have no box")
    const overlaps = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    expect(overlaps).toBe(false)

    await trash.click()
    await expect(toast(page, "Task deleted")).toBeVisible()
    await expect.poll(async () => (await api.trash()).map((task) => task.id)).toContain(taskId)
    await clickToastAction(page, "Task deleted", "Undo")
    await expect.poll(async () => (await api.trash()).map((task) => task.id)).not.toContain(taskId)
    await api.dispose()
  })

  test("task page: delete returns to the project and Undo restores the task", async ({ page }) => {
    const api = await Api.as("owner")
    const { projects, tasks } = seed().owner
    const taskId = tasks["Buy groceries"]
    const projectId = projects["E2E Project"]
    await page.goto(`/tasks/${taskId}`)
    await page.getByRole("button", { name: "Delete task" }).click()

    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}`))
    await expect(toast(page, "Task deleted")).toBeVisible()
    await expect.poll(async () => (await api.trash()).map((task) => task.id)).toContain(taskId)

    await clickToastAction(page, "Task deleted", "Undo")
    await expect.poll(async () => (await api.trash()).map((task) => task.id)).not.toContain(taskId)
    await expect(page).toHaveURL(new RegExp(`/tasks/${taskId}$`))
    await expect(page.getByRole("button", { name: "Delete task" })).toBeEnabled()
    await api.dispose()
  })
})
