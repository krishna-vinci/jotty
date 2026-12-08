import { expect } from "@playwright/test"

import { Api } from "./api"
import { TELEGRAM_URL } from "./env"

// Must match e2e/fake-telegram.mjs.
export const VALID_TOKEN = "123456:E2E-valid-token"
export const BOT_USERNAME = "jotty_e2e_bot"
const STATUS = "/notifications/telegram"

export interface SentMessage {
  message_id: number
  chat: { id: number }
  text: string
  parse_mode?: string
  reply_markup?: { inline_keyboard?: { text: string; callback_data?: string }[][] }
  edits: number
}

export interface TelegramStatus {
  configured: boolean
  linked: boolean
  bot_state: string
  subscription_notifications: boolean
  [key: string]: unknown
}

async function control<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${TELEGRAM_URL}/__control/${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`fake telegram ${path} -> ${response.status} ${await response.text()}`)
  return (await response.json()) as T
}

export const fakeTelegram = {
  reset: () => control("POST", "reset"),
  /** A private-chat text message from the given chat. The chat counts as started afterwards. */
  say: (chatId: number, text: string, username = "tester") => control("POST", "updates", { kind: "text", chat_id: chatId, text, username }),
  press: (chatId: number, messageId: number, data: string, username = "tester") =>
    control("POST", "updates", { kind: "callback", chat_id: chatId, message_id: messageId, data, username }),
  startChat: (chatId: number) => control("POST", "start", { chat_id: chatId }),
  messages: (chatId: number) => control<SentMessage[]>("GET", `messages?chat_id=${chatId}`),
  /** Waits for a message the bot sent to this chat that passes the test and returns the latest match. */
  async waitFor(chatId: number, test: (message: SentMessage) => boolean, timeout = 30_000): Promise<SentMessage> {
    let found: SentMessage | undefined
    await expect
      .poll(async () => {
        found = (await fakeTelegram.messages(chatId)).filter(test).at(-1)
        return found !== undefined
      }, { timeout, intervals: [250, 500, 1000] })
      .toBe(true)
    return found as SentMessage
  },
}

export function buttons(message: SentMessage) {
  return (message.reply_markup?.inline_keyboard ?? []).flat()
}

export async function connectBot(adminApi: Api, token = VALID_TOKEN) {
  await adminApi.send("put", `${STATUS}/bot`, { token })
  await expect
    .poll(async () => (await adminApi.get<TelegramStatus>(STATUS)).bot_state, { timeout: 30_000 })
    .toBe("ok")
}

export async function removeBot(adminApi: Api) {
  await adminApi.send("delete", `${STATUS}/bot`)
}

/** Links the user's account to a fake chat through the real one-tap flow. */
export async function linkChat(api: Api, chatId: number, username = "tester") {
  const { link_code } = await api.send<{ link_code: string }>("post", `${STATUS}/link-token`)
  await fakeTelegram.say(chatId, `/start ${link_code}`, username)
  await expect.poll(async () => (await api.get<TelegramStatus>(STATUS)).linked, { timeout: 30_000 }).toBe(true)
}

export function status(api: Api) {
  return api.get<TelegramStatus>(STATUS)
}
