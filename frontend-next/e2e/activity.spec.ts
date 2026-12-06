import { expect, seededFile, test } from "./support/fixtures"

const seed = seededFile()

test("editing a task shows the change in the Activity tab", async ({ page }) => {
  await page.goto(`/projects/${seed().owner.projects["E2E Project"]}?view=list`)
  await page.getByText("Fix login bug", { exact: true }).click()

  const dialog = page.getByRole("dialog")
  const title = dialog.locator("input").first()
  await expect(title).toHaveValue("Fix login bug")
  await title.fill("Fix login bug on mobile")
  await dialog.getByRole("button", { name: "Save Changes" }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText("Fix login bug on mobile", { exact: true })).toBeVisible()

  await page.getByText("Fix login bug on mobile", { exact: true }).click()
  await page.getByRole("dialog").getByRole("tab", { name: "Activity" }).click()
  const panel = page.getByRole("dialog").getByRole("tabpanel")
  await expect(panel.getByText('renamed to "Fix login bug on mobile"')).toBeVisible()
  await expect(panel.getByText("e2e-owner").first()).toBeVisible()
  await expect(panel.getByText("created this task")).toBeVisible()
})
