import { createServer } from "node:http";

// Stand-in for the Telegram Bot API, used by the e2e stack only.
// Bot API:  /bot<token>/<method>   (JSON, form or query parameters)
// Controls: /__control/*           (used by the browser specs, not by Jotty)
const TOKEN = "123456:E2E-valid-token";
const BOT = { id: 123456, is_bot: true, first_name: "Jotty E2E", username: "jotty_e2e_bot" };

let nextIncomingId = 500000;
let nextUpdateId = 1000; // never reset, so Jotty's stored offset stays valid
let updates = [];
let pollers = [];
let sent = [];
let actions = [];
let started = new Set();
let nextMessageId = new Map();

const ok = (result) => ({ status: 200, body: { ok: true, result } });
const fail = (status, description) => ({ status, body: { ok: false, error_code: status, description } });

function reset() {
  updates = [];
  sent = [];
  actions = [];
  started = new Set();
  nextMessageId = new Map();
}

function messageId(chatId) {
  const next = (nextMessageId.get(chatId) ?? 0) + 1;
  nextMessageId.set(chatId, next);
  return next;
}

function pending(offset) {
  return updates.filter((update) => offset === undefined || update.update_id >= offset);
}

function finishPoll(poller, result) {
  clearTimeout(poller.timer);
  if (poller.done) return;
  poller.done = true;
  poller.respond(result);
}

function wakePollers() {
  for (const poller of [...pollers]) {
    const ready = pending(poller.offset);
    if (ready.length === 0) continue;
    pollers = pollers.filter((item) => item !== poller);
    finishPoll(poller, ok(ready.slice(0, poller.limit)));
  }
}

function addUpdate(update) {
  const full = { update_id: nextUpdateId++, ...update };
  updates.push(full);
  wakePollers();
  return full;
}

function user(chatId, extra = {}) {
  return { id: chatId, is_bot: false, first_name: extra.first_name ?? "Tester", username: extra.username, language_code: "en" };
}

function buildUpdate(input) {
  if (input.update) return input.update;
  const chatId = Number(input.chat_id);
  if (!Number.isFinite(chatId)) throw new Error("chat_id is required");
  const from = user(chatId, input);
  const chat = { id: chatId, type: input.chat_type ?? "private", first_name: from.first_name, username: from.username };
  const date = Math.floor(Date.now() / 1000);
  if (input.kind === "callback") {
    const message = sent.find((item) => item.chat.id === chatId && item.message_id === Number(input.message_id));
    return {
      callback_query: {
        id: String(Date.now()) + Math.floor(Math.random() * 1000),
        from,
        message: message ? { message_id: message.message_id, chat, date, text: message.text } : { message_id: Number(input.message_id), chat, date },
        chat_instance: "e2e",
        data: String(input.data ?? ""),
      },
    };
  }
  const text = String(input.text ?? "");
  const entities = text.startsWith("/") ? [{ type: "bot_command", offset: 0, length: text.split(/\s/)[0].length }] : undefined;
  return { message: { message_id: nextIncomingId++, from, chat, date, text, entities } };
}

function markStarted(update) {
  const chat = update.message?.chat ?? update.callback_query?.message?.chat;
  if (chat && chat.type === "private") started.add(chat.id);
}

async function readParams(request, url) {
  const params = Object.fromEntries(url.searchParams);
  if (request.method !== "POST") return params;
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return params;
  const type = request.headers["content-type"] ?? "";
  if (type.includes("application/json")) return { ...params, ...JSON.parse(raw) };
  return { ...params, ...Object.fromEntries(new URLSearchParams(raw)) };
}

function parseMarkup(value) {
  if (value === undefined || value === null) return undefined;
  return typeof value === "string" ? JSON.parse(value) : value;
}

function findSent(params) {
  return sent.find((item) => item.chat.id === Number(params.chat_id) && item.message_id === Number(params.message_id));
}

const methods = {
  getMe: () => ok(BOT),
  getWebhookInfo: () => ok({ url: "", has_custom_certificate: false, pending_update_count: pending().length }),
  deleteWebhook: () => ok(true),
  setMyCommands: () => ok(true),
  sendChatAction: (params) => {
    actions.push({ chat_id: Number(params.chat_id), action: params.action, at: Date.now() });
    return ok(true);
  },
  answerCallbackQuery: (params) => {
    actions.push({ callback_query_id: params.callback_query_id, text: params.text, at: Date.now() });
    return ok(true);
  },
  sendMessage: (params) => {
    if (params.chat_id === undefined || params.chat_id === "") return fail(400, "Bad Request: chat_id is empty");
    if (!params.text) return fail(400, "Bad Request: message text is empty");
    const chatId = Number(params.chat_id);
    if (!started.has(chatId)) return fail(400, "Bad Request: chat not found");
    const message = {
      message_id: messageId(chatId),
      date: Math.floor(Date.now() / 1000),
      chat: { id: chatId, type: "private" },
      from: BOT,
      text: String(params.text),
      parse_mode: params.parse_mode,
      reply_markup: parseMarkup(params.reply_markup),
      edits: 0,
    };
    sent.push(message);
    return ok(message);
  },
  editMessageText: (params) => {
    const message = findSent(params);
    if (!message) return fail(400, "Bad Request: message to edit not found");
    if (!params.text) return fail(400, "Bad Request: message text is empty");
    message.text = String(params.text);
    message.parse_mode = params.parse_mode;
    message.reply_markup = parseMarkup(params.reply_markup);
    message.edits += 1;
    return ok(message);
  },
  editMessageReplyMarkup: (params) => {
    const message = findSent(params);
    if (!message) return fail(400, "Bad Request: message to edit not found");
    message.reply_markup = parseMarkup(params.reply_markup);
    message.edits += 1;
    return ok(message);
  },
};

const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://fake-telegram");
  const send = (result) => {
    if (response.destroyed || response.writableEnded) return;
    response.writeHead(result.status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(result.body));
  };

  if (url.pathname === "/health") return send({ status: 200, body: { status: "ok" } });

  let params;
  try {
    params = await readParams(request, url);
  } catch {
    return send(fail(400, "Bad Request: invalid parameters"));
  }

  if (url.pathname.startsWith("/__control/")) {
    const name = url.pathname.slice("/__control/".length);
    try {
      if (name === "reset" && request.method === "POST") {
        reset();
        return send({ status: 200, body: { ok: true } });
      }
      if (name === "updates" && request.method === "POST") {
        const update = addUpdate(buildUpdate(params));
        // Pressing start (or any message) opens the chat for the bot, like the real app.
        markStarted(update);
        return send({ status: 200, body: update });
      }
      if (name === "start" && request.method === "POST") {
        started.add(Number(params.chat_id));
        return send({ status: 200, body: { ok: true } });
      }
      if (name === "messages" && request.method === "GET") {
        const chat = params.chat_id === undefined ? null : Number(params.chat_id);
        return send({ status: 200, body: sent.filter((item) => chat === null || item.chat.id === chat) });
      }
      if (name === "actions" && request.method === "GET") {
        return send({ status: 200, body: actions });
      }
    } catch (error) {
      return send(fail(400, String(error.message ?? error)));
    }
    return send(fail(404, "Not Found"));
  }

  const match = /^\/bot([^/]+)\/([A-Za-z]+)$/.exec(url.pathname);
  if (!match) return send(fail(404, "Not Found"));
  const [, token, method] = match;
  if (token !== TOKEN) return send(fail(401, "Unauthorized"));

  if (method === "getUpdates") {
    const offset = params.offset === undefined ? undefined : Number(params.offset);
    const limit = Math.max(1, Math.min(Number(params.limit ?? 100), 100));
    const timeout = Math.max(0, Number(params.timeout ?? 0));
    if (offset !== undefined) updates = updates.filter((update) => update.update_id >= offset);
    const ready = pending(offset);
    if (ready.length > 0 || timeout === 0) return send(ok(ready.slice(0, limit)));
    // Telegram allows one poller per bot: a new poll ends the older one with 409.
    for (const older of pollers) finishPoll(older, fail(409, "Conflict: terminated by other getUpdates request"));
    pollers = [];
    const poller = { offset, limit, respond: send, done: false, timer: null };
    poller.timer = setTimeout(() => {
      pollers = pollers.filter((item) => item !== poller);
      finishPoll(poller, ok([]));
    }, timeout * 1000);
    pollers.push(poller);
    response.on("close", () => {
      pollers = pollers.filter((item) => item !== poller);
      clearTimeout(poller.timer);
      poller.done = true;
    });
    return;
  }

  const handler = methods[method];
  if (!handler) return send(fail(404, "Not Found"));
  try {
    return send(handler(params));
  } catch {
    return send(fail(400, "Bad Request: invalid parameters"));
  }
});

server.listen(8788, "0.0.0.0");
