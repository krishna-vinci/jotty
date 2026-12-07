import type { Page } from "@playwright/test"

import { expect, seededFile, test } from "./support/fixtures"

// Written against the fake Pi service: keywords "overdue", "move", "plan project", "delete",
// "slow" and "fail" select a scripted reply; any other text is echoed.
const seed = seededFile({ each: true })

function composer(page: Page) {
  return page.getByRole("textbox", { name: "Message the assistant" })
}

async function send(page: Page, text: string) {
  await composer(page).fill(text)
  await composer(page).press("Enter")
}

function assistant(page: Page) {
  return page.locator('[data-message-role="assistant"]')
}

function pendingCard(page: Page) {
  return page.locator('[data-proposal-status="pending"]')
}

test.describe("assistant chat", () => {
  test("empty state, echo reply and keyboard behaviour", async ({ page }) => {
    await page.goto("/chat")
    await expect(page.getByRole("heading", { level: 1, name: "Assistant" })).toBeVisible()
    for (const starter of ["Plan today", "What is overdue?", "Break down a project"]) {
      await expect(page.getByRole("button", { name: starter })).toBeVisible()
    }
    await expect(page.getByText(/Messages and the task details needed to answer are sent to/)).toBeVisible()

    await composer(page).fill("first line")
    await composer(page).press("Shift+Enter")
    await composer(page).type("second line")
    await expect(composer(page)).toHaveValue("first line\nsecond line")
    await expect(page.locator('[data-message-role="user"]')).toHaveCount(0)

    await composer(page).press("Enter")
    await expect(page.locator('[data-message-role="user"]')).toHaveCount(1)
    await expect(assistant(page).first()).toContainText("second line")
    await expect(composer(page)).toHaveValue("")
  })

  test("conversation is created on first send, not on page open", async ({ page, ownerApi }) => {
    await page.goto("/chat")
    await expect(page.getByRole("button", { name: "What is overdue?" })).toBeVisible()
    expect(await ownerApi.get<unknown[]>("/chat/conversations")).toHaveLength(0)
    await send(page, "hello there")
    await expect(assistant(page).first()).toBeVisible()
    await expect.poll(async () => (await ownerApi.get<unknown[]>("/chat/conversations")).length).toBe(1)
  })

  test("overdue starter answers with task links", async ({ page }) => {
    await page.goto("/chat")
    await page.getByRole("button", { name: "What is overdue?" }).click()
    const link = assistant(page).first().locator('a[href^="/tasks/"]').first()
    await expect(link).toBeVisible()
    await link.click()
    await expect(page).toHaveURL(/\/tasks\/\d+$/)
  })

  test("reschedule proposal: partial selection, apply, receipt", async ({ page }) => {
    await page.goto("/chat")
    await send(page, "move the errands to Friday")
    const card = pendingCard(page)
    await expect(card).toBeVisible()
    const checkboxes = card.getByRole("checkbox")
    const total = await checkboxes.count()
    expect(total).toBeGreaterThanOrEqual(2)
    await expect(card.getByRole("button", { name: `Update ${total} tasks` })).toBeVisible()
    await checkboxes.first().click()
    await expect(card.getByRole("button", { name: `Update ${total - 1} ${total - 1 === 1 ? "task" : "tasks"}` })).toBeVisible()
    await card.getByRole("button", { name: /^Update \d+ tasks?$/ }).click()
    const receipt = page.locator('[data-proposal-status="applied"]')
    await expect(receipt).toBeVisible()
    await expect(receipt.getByText("Applied")).toBeVisible()
    await expect(receipt.locator('a[href^="/tasks/"]').first()).toBeVisible()
  })

  test("new project proposal nests subtasks and applies", async ({ page }) => {
    await page.goto("/chat")
    await send(page, "plan project: kitchen repaint")
    const card = pendingCard(page)
    await expect(card).toBeVisible()
    const boxes = card.getByRole("checkbox")
    const total = await boxes.count()
    expect(total).toBeGreaterThanOrEqual(2)
    await expect(card.getByRole("button", { name: new RegExp(`^Create 1 project and ${total} tasks$`) })).toBeVisible()

    // Unchecking the parent unchecks its children, which leaves nothing to apply.
    await boxes.first().click()
    await expect(card.getByRole("button", { name: "Nothing selected" })).toBeDisabled()
    await boxes.first().click()
    await expect(card.getByRole("button", { name: new RegExp(`^Create 1 project and ${total} tasks$`) })).toBeVisible()

    await card.getByRole("button", { name: /^Create 1 project/ }).click()
    const receipt = page.locator('[data-proposal-status="applied"]')
    await expect(receipt).toBeVisible()
    await expect(receipt.locator('a[href^="/projects/"]')).toBeVisible()
  })

  test("delete proposal is destructive, moves to Trash and links there", async ({ page }) => {
    await page.goto("/chat")
    await send(page, "delete the old task")
    const card = pendingCard(page)
    await expect(card).toBeVisible()
    await expect(card.getByText("Move to Trash").first()).toBeVisible()
    await card.getByRole("button", { name: /^Move \d+ tasks? to Trash$/ }).click()
    const receipt = page.locator('[data-proposal-status="applied"]')
    await expect(receipt).toBeVisible()
    await receipt.getByRole("link", { name: "moved to Trash" }).first().click()
    await expect(page).toHaveURL(/\/settings\/trash$/)
  })

  test("dismiss collapses the card; a newer proposal supersedes the older one", async ({ page }) => {
    await page.goto("/chat")
    await send(page, "move the errands to Friday")
    await expect(pendingCard(page)).toBeVisible()
    await pendingCard(page).getByRole("button", { name: "Dismiss" }).click()
    await expect(page.locator('[data-proposal-status="dismissed"]')).toBeVisible()
    await expect(pendingCard(page)).toHaveCount(0)

    await send(page, "move the errands to Friday")
    await expect(pendingCard(page)).toBeVisible()
    await send(page, "move the errands to Saturday")
    await expect(page.locator('[data-proposal-status="superseded"]')).toHaveCount(1)
    await expect(pendingCard(page)).toHaveCount(1)
  })

  test("reload reopens the latest conversation with its pending card", async ({ page }) => {
    await page.goto("/chat")
    await send(page, "move the errands to Friday")
    await expect(pendingCard(page)).toBeVisible()
    await page.reload()
    await expect(pendingCard(page)).toBeVisible()
    await expect(page.locator('[data-message-role="user"]').first()).toContainText("move the errands")
  })

  test("Stop keeps the text so far", async ({ page }) => {
    await page.goto("/chat")
    await send(page, "slow answer please")
    await page.getByRole("button", { name: "Stop" }).click()
    await expect(page.locator('[data-message-role="assistant"][data-status="stopped"]')).toBeVisible()
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible()
  })

  test("a failed reply shows the error and Retry", async ({ page }) => {
    await page.goto("/chat")
    await send(page, "fail now")
    const alert = page.getByRole("alert").filter({ has: page.getByRole("button", { name: "Retry" }) })
    await expect(alert).toBeVisible()
    await alert.getByRole("button", { name: "Retry" }).click()
    await expect(page.getByRole("alert").filter({ has: page.getByRole("button", { name: "Retry" }) })).toBeVisible()
    await expect(page.locator('[data-message-role="assistant"][data-status="error"]').last()).toBeVisible()
  })

  test("history opens a chat and deletes it after confirming", async ({ page }) => {
    await page.goto("/chat")
    await send(page, "first chat topic")
    await expect(assistant(page).first()).toContainText("first chat topic")
    await page.getByRole("button", { name: "New chat" }).click()
    await expect(page.getByRole("button", { name: "What is overdue?" })).toBeVisible()
    await send(page, "second chat topic")
    await expect(assistant(page).first()).toContainText("second chat topic")

    await page.getByRole("button", { name: "History" }).click()
    await page.getByRole("button", { name: /first chat topic/ }).first().click()
    await expect(page.locator('[data-message-role="user"]').first()).toContainText("first chat topic")

    await page.getByRole("button", { name: "History" }).click()
    await page.getByRole("button", { name: /^Delete chat/ }).first().click()
    await expect(page.getByRole("heading", { name: "Delete this chat?" })).toBeVisible()
    await page.getByRole("button", { name: "Delete chat", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Delete this chat?" })).toBeHidden()
  })

  test("project chip starts a new chat and can be removed", async ({ page }) => {
    const projectId = seed().owner.projects["E2E Project"]
    await page.goto(`/chat?project=${projectId}`)
    const chip = page.getByTestId("project-chip")
    await expect(chip).toContainText("E2E Project")
    await chip.getByRole("button", { name: "Remove project" }).click()
    await expect(chip).toHaveCount(0)
  })

  test("project menu and palette lead to the assistant", async ({ page }) => {
    const projectId = seed().owner.projects["E2E Project"]
    await page.goto(`/projects/${projectId}`)
    await page.getByRole("button", { name: "Project actions" }).first().click()
    await page.getByRole("menuitem", { name: "Ask about this project" }).click()
    await expect(page).toHaveURL(new RegExp(`/chat\\?project=${projectId}$`))

    await page.goto("/overview")
    await page.getByRole("button", { name: "Search (Ctrl+K)" }).click()
    await page.getByRole("option", { name: "Ask assistant" }).click()
    await expect(page).toHaveURL(/\/chat$/)
    await page.getByRole("link", { name: "Assistant" }).first().click()
    await expect(page).toHaveURL(/\/chat$/)
  })

  test("offline disables the composer with a note", async ({ page, context }) => {
    await page.goto("/chat")
    await expect(composer(page)).toBeEnabled()
    await context.setOffline(true)
    await expect(page.getByText("You are offline. The assistant needs a connection.")).toBeVisible()
    await expect(composer(page)).toBeDisabled()
    await expect(page.getByRole("button", { name: "Send" })).toBeDisabled()
    await expect(page.getByRole("button", { name: "Dictate a message" })).toBeDisabled()
    await context.setOffline(false)
    await expect(composer(page)).toBeEnabled()
  })
})
