import type { Page } from "@playwright/test"

import { Api } from "./support/api"
import { expect, seededFile, test, toast, clickToastAction } from "./support/fixtures"

const seed = seededFile()

interface ApiProject {
  id: number
  name: string
  color: string | null
  archived_at: string | null
}

async function createProject(api: Api, name: string, withTask = false) {
  const project = await api.send<ApiProject>("post", "/projects", { name })
  if (withTask) await api.send("post", "/tasks", { content: `${name} task`, project_id: project.id })
  return project
}

// The sidebar renders one menu per project; the page header menu is the sibling of the title.
const menuButton = (page: Page) => page.locator('h1 ~ [aria-label="Project actions"]')

const allProjects = (api: Api) => api.get<ApiProject[]>("/projects?include_archived=true")

test.describe("project menu", () => {
  test("rename inline", async ({ page }) => {
    const api = await Api.as("owner")
    const project = await createProject(api, "Menu Rename")
    await page.goto(`/projects/${project.id}`)
    // The inline rename input can lose focus to the closing menu and disappear again, so retry the open.
    const input = page.getByLabel("Project name")
    await expect(async () => {
      await menuButton(page).click()
      await page.getByRole("menuitem", { name: "Rename" }).click()
      await expect(input).toBeVisible({ timeout: 2000 })
      await expect(input).toBeFocused({ timeout: 1000 })
    }).toPass({ timeout: 15_000 })
    await input.fill("Menu Renamed")
    await input.press("Enter")
    await expect(page.getByRole("heading", { level: 1, name: "Menu Renamed" })).toBeVisible()
    await expect.poll(async () => (await api.get<ApiProject>(`/projects/${project.id}`)).name).toBe("Menu Renamed")
    await api.dispose()
  })

  test("color", async ({ page }) => {
    const api = await Api.as("owner")
    const project = await createProject(api, "Menu Color")
    await page.goto(`/projects/${project.id}`)
    await menuButton(page).click()
    await page.getByRole("menuitem", { name: "Color" }).click()
    await page.getByRole("button", { name: "Color #ef4444" }).click()
    await expect(page.getByRole("dialog")).toBeHidden()
    await expect.poll(async () => (await api.get<ApiProject>(`/projects/${project.id}`)).color).toBe("#ef4444")
    await expect(page.locator("h1 span[aria-hidden]")).toBeVisible()
    await api.dispose()
  })

  test("duplicate creates a new project", async ({ page }) => {
    const api = await Api.as("owner")
    await page.goto(`/projects/${seed().owner.projects["E2E Project"]}`)
    await menuButton(page).click()
    await page.getByRole("menuitem", { name: "Duplicate" }).click()
    await expect(toast(page, "Created E2E Project (copy)")).toBeVisible()
    await expect(page.getByRole("heading", { level: 1, name: "E2E Project (copy)" })).toBeVisible()
    await expect(page).toHaveURL(/\/projects\/\d+/)
    await expect.poll(async () => (await allProjects(api)).map((project) => project.name)).toContain("E2E Project (copy)")
    await expect(page.getByRole("link", { name: "E2E Project (copy)" })).toBeVisible()
    await api.dispose()
  })

  test("archive with undo", async ({ page }) => {
    const api = await Api.as("owner")
    const project = await createProject(api, "Menu Archive", true)
    await page.goto(`/projects/${project.id}`)
    await menuButton(page).click()
    await page.getByRole("menuitem", { name: "Archive", exact: true }).click()
    await expect(page.getByText("Archived", { exact: true })).toBeVisible()
    await expect
      .poll(async () => (await api.get<ApiProject>(`/projects/${project.id}`)).archived_at)
      .not.toBeNull()

    await clickToastAction(page, "Project archived", "Undo")
    await expect(page.getByText("Archived", { exact: true })).toHaveCount(0)
    await expect.poll(async () => (await api.get<ApiProject>(`/projects/${project.id}`)).archived_at).toBeNull()
    await api.dispose()
  })

  test("delete requires archive and the typed name", async ({ page }) => {
    const api = await Api.as("owner")
    const project = await createProject(api, "Menu Delete", true)
    await page.goto(`/projects/${project.id}`)

    await menuButton(page).click()
    await page.getByRole("menuitem", { name: "Delete" }).click()
    const dialog = page.getByRole("dialog")
    const confirm = dialog.getByRole("button", { name: "Delete project" })
    await expect(confirm).toBeDisabled()
    await dialog.getByLabel("Type the project name to confirm").fill("Menu Delet")
    await expect(confirm).toBeDisabled()
    await dialog.getByLabel("Type the project name to confirm").fill("Menu Delete")
    await expect(confirm).toBeEnabled()
    await confirm.click()
    await expect(dialog.getByRole("alert")).toContainText("Archive")
    await dialog.getByRole("button", { name: "Archive instead" }).click()
    await expect(page.getByText("Archived", { exact: true })).toBeVisible()
    await expect(dialog).toBeHidden()

    await menuButton(page).click()
    await page.getByRole("menuitem", { name: "Delete" }).click()
    await page.getByRole("dialog").getByLabel("Type the project name to confirm").fill("Menu Delete")
    await page.getByRole("dialog").getByRole("button", { name: "Delete project" }).click()
    await expect(toast(page, "Moved 1 task to trash")).toBeVisible()
    await expect(page).toHaveURL(/\/overview$/)
    await expect.poll(async () => (await allProjects(api)).map((item) => item.name)).not.toContain("Menu Delete")
    await api.dispose()
  })

  test("Inbox cannot be archived or deleted", async ({ page }) => {
    await page.goto(`/projects/${seed().owner.projects["Inbox"]}`)
    await menuButton(page).click()
    await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible()
    await expect(page.getByRole("menuitem", { name: "Archive", exact: true })).toHaveCount(0)
    await expect(page.getByRole("menuitem", { name: "Delete" })).toHaveCount(0)
  })
})
