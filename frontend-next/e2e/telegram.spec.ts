import type { Page } from "@playwright/test"

import { authFile } from "./support/env"
import { expect, seededFile, test } from "./support/fixtures"
import { BOT_USERNAME, VALID_TOKEN, buttons, connectBot, fakeTelegram, linkChat, removeBot, status } from "./support/telegram"

// Written against the fake Telegram service (e2e/fake-telegram.mjs) and the fake Pi service.
// Every test starts and ends with no bot configured, so other specs never see one.
const seed = seededFile({ each: true })

const CHAT = 7001

test.beforeEach(async ({ adminApi }) => {
  await removeBot(adminApi)
  await fakeTelegram.reset()
})

test.afterEach(async ({ adminApi }) => {
  await removeBot(adminApi)
  await fakeTelegram.reset()
})

async function open(page: Page) {
  await page.goto("/settings/notifications")
  await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible()
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
    bodyScroll: document.body.scrollWidth,
  }))
  expect(overflow.scroll).toBeLessThanOrEqual(overflow.client)
  expect(overflow.bodyScroll).toBeLessThanOrEqual(overflow.client)
}

function expectReadable(text: string | null) {
  expect(text ?? "").not.toMatch(/[{}[\]]|"detail"|\[object/)
}

test.describe("administrator", () => {
  test.use({ storageState: authFile("admin") })

  test("connects a bot: wrong token first, token never shown or returned", async ({ page, adminApi }) => {
    const bodies: string[] = []
    page.on("response", async (response) => {
      if (!response.url().includes("/v1/notifications/telegram")) return
      bodies.push(await response.text().catch(() => ""))
    })

    await open(page)
    await expect(page.getByText("Open @BotFather")).toBeVisible()
    await expect(page.getByText("stored in Jotty's database and included in its backups")).toBeVisible()
    const field = page.getByLabel("Bot token")
    await expect(field).toHaveAttribute("type", "password")
    await expect(field).toHaveAttribute("autocomplete", "off")

    await field.fill("999:wrong-token")
    await page.getByRole("button", { name: "Connect bot" }).click()
    const alert = page.getByRole("alert").filter({ hasText: /\S/ }).first()
    await expect(alert).toBeVisible()
    expectReadable(await alert.textContent())
    expect((await status(adminApi)).configured).toBe(false)

    await field.fill(VALID_TOKEN)
    await page.getByRole("button", { name: "Connect bot" }).click()
    await expect(page.getByTestId("telegram-bot-status")).toContainText(`@${BOT_USERNAME} is connected`)
    await expect(page.getByTestId("telegram-bot-status").getByRole("link", { name: `@${BOT_USERNAME}` })).toHaveAttribute("href", `https://t.me/${BOT_USERNAME}`)
    await expect(page.getByLabel("Bot token")).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Change token" })).toBeVisible()

    await page.reload()
    await expect(page.getByTestId("telegram-bot-status")).toContainText("is connected")
    await page.getByRole("button", { name: "Change token" }).click()
    await expect(page.getByLabel("Bot token")).toHaveValue("")
    expect(await page.content()).not.toContain(VALID_TOKEN)
    expect(JSON.stringify(await status(adminApi))).not.toContain(VALID_TOKEN)
    expect(bodies.length).toBeGreaterThan(0)
    for (const body of bodies) expect(body).not.toContain(VALID_TOKEN)
    await page.getByRole("button", { name: "Cancel" }).click()

    await page.getByRole("button", { name: "Remove token" }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Remove token" }).click()
    await expect(page.getByRole("button", { name: "Connect bot" })).toBeVisible()
    expect((await status(adminApi)).configured).toBe(false)
  })
})

test.describe("regular user", () => {
  test("sees no bot controls and is asked to contact the administrator", async ({ page, adminApi }) => {
    await open(page)
    await expect(page.getByText("Ask your administrator to connect a Telegram bot.")).toBeVisible()
    await expect(page.getByLabel("Bot token")).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Connect bot" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Connect Telegram" })).toHaveCount(0)

    await connectBot(adminApi)
    await page.reload()
    await expect(page.getByTestId("telegram-bot-status")).toContainText(`@${BOT_USERNAME} is connected`)
    await expect(page.getByRole("button", { name: "Change token" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Remove token" })).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Connect Telegram" })).toBeVisible()
  })

  test("connects by link code, sends a test message and disconnects", async ({ page, adminApi, ownerApi }) => {
    await connectBot(adminApi)
    await open(page)
    await page.getByRole("button", { name: "Connect Telegram" }).click()
    const link = page.getByRole("link", { name: /Open Telegram/ })
    await expect(link).toBeVisible()
    const href = (await link.getAttribute("href")) ?? ""
    expect(href).toMatch(new RegExp(`^https://t\\.me/${BOT_USERNAME}\\?start=`))
    await expect(page.getByText("Press Start in the chat")).toBeVisible()

    await fakeTelegram.say(CHAT, `/start ${new URL(href).searchParams.get("start")}`, "tester")
    await expect(page.getByTestId("telegram-linked")).toContainText("@tester", { timeout: 15_000 })
    await expect(page.getByText("Telegram is connected.")).toBeVisible()
    expect((await status(ownerApi)).linked).toBe(true)

    await page.getByRole("button", { name: "Send test" }).click()
    await expect(page.getByText("Test message sent")).toBeVisible()
    await fakeTelegram.waitFor(CHAT, (message) => /test/i.test(message.text))

    await page.getByRole("button", { name: "Disconnect" }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click()
    await expect(page.getByRole("button", { name: "Connect Telegram" })).toBeVisible()
    expect((await status(ownerApi)).linked).toBe(false)
  })

  test("connects with a chat ID after confirming in Telegram", async ({ page, adminApi, ownerApi }) => {
    await connectBot(adminApi)
    await fakeTelegram.say(7002, "/start")
    await open(page)
    await page.getByText("Use a chat ID instead").click()
    await expect(page.getByText(`Send /start to @${BOT_USERNAME} to see your chat ID.`)).toBeVisible()
    await page.getByLabel("Chat ID").fill("7002")
    await page.getByRole("button", { name: "Send confirmation" }).click()
    await expect(page.getByText("Press Connect in Telegram")).toBeVisible()

    const prompt = await fakeTelegram.waitFor(7002, (message) => message.text.includes("Connect this chat to Jotty account e2e-owner"))
    const connect = buttons(prompt).find((button) => /connect/i.test(button.text) && !/cancel/i.test(button.text))
    expect(connect?.callback_data).toBeTruthy()
    await fakeTelegram.press(7002, prompt.message_id, connect?.callback_data ?? "")

    await expect(page.getByTestId("telegram-linked")).toBeVisible({ timeout: 15_000 })
    expect((await status(ownerApi)).telegram_chat_id).toBe("7002")
  })

  test("a chat ID that never pressed Start is explained", async ({ page, adminApi }) => {
    await connectBot(adminApi)
    await open(page)
    await page.getByText("Use a chat ID instead").click()
    await page.getByLabel("Chat ID").fill("7999")
    await page.getByRole("button", { name: "Send confirmation" }).click()
    await expect(page.getByRole("alert").filter({ hasText: "Open the bot in Telegram and press Start, then try again." })).toBeVisible()
    await expect(page.getByText("Press Connect in Telegram")).toHaveCount(0)
  })

  test("saves message preferences and shows validation sentences", async ({ page, adminApi, ownerApi }) => {
    await connectBot(adminApi)
    await linkChat(ownerApi, CHAT)
    const subscriptions = (await status(ownerApi)).subscription_notifications
    await open(page)

    const save = page.getByRole("button", { name: "Save", exact: true })
    await expect(save).toBeDisabled()
    await expect(page.getByText("Subscribed task updates")).toHaveCount(0)
    await expect(page.getByLabel("Digest time")).toHaveCount(0)

    await page.getByRole("checkbox", { name: "Daily digest" }).click()
    await expect(page.getByLabel("Digest time")).toBeVisible()
    await expect(page.getByText("Time zone: UTC")).toBeVisible()
    await expect(save).toBeEnabled()

    await page.getByLabel("Digest time").fill("08:00")
    await page.getByLabel("From").fill("22:00")
    await save.click()
    const alert = page.getByRole("alert").filter({ hasText: /\S/ }).first()
    await expect(alert).toBeVisible()
    expectReadable(await alert.textContent())

    await page.getByLabel("Until").fill("07:00")
    await page.getByLabel("Digest time").fill("23:00")
    await save.click()
    await expect(alert).toBeVisible()
    expectReadable(await alert.textContent())

    await page.getByLabel("Digest time").fill("08:30")
    await save.click()
    await expect(page.getByText("Saved.")).toBeVisible()
    await expect(save).toBeDisabled()

    await page.reload()
    await expect(page.getByRole("checkbox", { name: "Daily digest" })).toBeChecked()
    await expect(page.getByLabel("Digest time")).toHaveValue("08:30")
    await expect(page.getByLabel("From")).toHaveValue("22:00")
    await expect(page.getByLabel("Until")).toHaveValue("07:00")
    expect((await status(ownerApi)).subscription_notifications).toBe(subscriptions)

    await page.getByRole("button", { name: "Clear" }).click()
    await expect(page.getByLabel("From")).toHaveValue("")
    await expect(save).toBeEnabled()
    await page.getByRole("checkbox", { name: "Telegram notifications" }).click()
    await expect(page.getByRole("checkbox", { name: "Reminders" })).toBeDisabled()
    await expect(page.getByRole("checkbox", { name: "Daily digest" })).toBeDisabled()
  })

  test("Send digest now delivers the digest", async ({ page, adminApi, ownerApi }) => {
    await connectBot(adminApi)
    await linkChat(ownerApi, CHAT)
    await open(page)
    await page.getByRole("checkbox", { name: "Daily digest" }).click()
    await page.getByRole("button", { name: "Save", exact: true }).click()
    await expect(page.getByText("Saved.")).toBeVisible()
    await page.getByRole("button", { name: "Send digest now" }).click()
    const digest = await fakeTelegram.waitFor(CHAT, (message) => message.text.includes("Call dentist"))
    expect(digest.text).toMatch(/overdue/i)
  })

  test("disconnecting asks first and unlinks the chat", async ({ page, adminApi, ownerApi }) => {
    await connectBot(adminApi)
    await linkChat(ownerApi, CHAT)
    await open(page)
    await page.getByRole("button", { name: "Disconnect" }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(page.getByTestId("telegram-linked")).toBeVisible()
    await page.getByRole("button", { name: "Disconnect" }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click()
    await expect(page.getByRole("button", { name: "Connect Telegram" })).toBeVisible()
    await expect(page.getByRole("checkbox", { name: "Reminders" })).toHaveCount(0)
    expect((await status(ownerApi)).linked).toBe(false)
  })
})

test.describe("bot conversations", () => {
  test("/add creates an Inbox task that shows in the web app", async ({ page, adminApi, ownerApi }) => {
    await connectBot(adminApi)
    await linkChat(ownerApi, CHAT)
    await fakeTelegram.say(CHAT, "/add Pay the electricity bill")
    await expect
      .poll(async () => (await ownerApi.tasks(seed().owner.projects["Inbox"])).some((task) => task.content === "Pay the electricity bill"), { timeout: 30_000 })
      .toBe(true)
    await page.goto(`/projects/${seed().owner.projects["Inbox"]}`)
    await expect(page.getByText("Pay the electricity bill", { exact: true })).toBeVisible()
  })

  test("a message to the Assistant becomes a proposal and Apply creates it", async ({ page, adminApi, ownerApi }) => {
    await connectBot(adminApi)
    await linkChat(ownerApi, CHAT)
    await fakeTelegram.say(CHAT, "plan project for the kitchen")
    const proposal = await fakeTelegram.waitFor(CHAT, (message) => buttons(message).some((button) => /^Apply/.test(button.text)), 45_000)
    expect(proposal.text).toContain("Repaint kitchen")
    const apply = buttons(proposal).find((button) => /^Apply/.test(button.text))
    await fakeTelegram.press(CHAT, proposal.message_id, apply?.callback_data ?? "")

    await expect
      .poll(async () => {
        const projects = await ownerApi.get<{ id: number; name: string }[]>("/projects")
        const home = projects.find((project) => project.name === "Home")
        return home ? (await ownerApi.tasks(home.id)).some((task) => task.content === "Repaint kitchen") : false
      }, { timeout: 30_000 })
      .toBe(true)
    await expect
      .poll(async () => buttons((await fakeTelegram.messages(CHAT)).find((message) => message.message_id === proposal.message_id) ?? proposal).length, { timeout: 15_000 })
      .toBe(0)

    await page.goto("/projects")
    await page.getByRole("link", { name: "Home" }).first().click()
    await expect(page.getByText("Repaint kitchen", { exact: true })).toBeVisible()
  })
})

test.describe("narrow screen", () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test("every card fits 375px without horizontal scroll", async ({ page, adminApi, ownerApi }) => {
    await open(page)
    await expectNoHorizontalScroll(page)

    await connectBot(adminApi)
    await page.reload()
    await expect(page.getByRole("button", { name: "Connect Telegram" })).toBeVisible()
    await page.getByText("Use a chat ID instead").click()
    await expectNoHorizontalScroll(page)

    await linkChat(ownerApi, CHAT)
    await page.reload()
    await page.getByRole("checkbox", { name: "Daily digest" }).click()
    await expect(page.getByLabel("Digest time")).toBeVisible()
    await expectNoHorizontalScroll(page)
    const box = await page.getByRole("button", { name: "Save", exact: true }).boundingBox()
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375)
  })
})
