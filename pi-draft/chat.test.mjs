import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import test from "node:test";
import {
  createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall,
} from "@earendil-works/pi-ai";

import { chat } from "./chat.mjs";

const fixture = JSON.parse(await readFile(new URL(
  "../docs/superpowers/specs/2026-12-07-ai-chat-fixtures.json", import.meta.url,
)));
const request = fixture.pi_request;

async function setup(t, options = {}) {
  const faux = fauxProvider({
    api: "faux", provider: request.provider, models: [{ id: request.model }], ...options,
  });
  const models = createModels();
  models.setProvider(faux.provider);
  const calls = [];
  const runtime = {
    streamSimple(...args) {
      const stream = models.streamSimple(...args);
      const call = { stream, events: [] };
      calls.push(call);
      return {
        result: () => stream.result(),
        async *[Symbol.asyncIterator]() {
          for await (const event of stream) {
            call.events.push(event.type);
            yield event;
          }
        },
      };
    },
  };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    try {
      await chat(JSON.parse(Buffer.concat(chunks)), res, runtime, faux.models);
    } catch (error) {
      res.writeHead(error.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: error.message }));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const post = (body = request, signal) => fetch(`http://127.0.0.1:${server.address().port}/chat`, {
    method: "POST", body: JSON.stringify(body), signal,
  });
  return { faux, calls, post };
}

async function lines(response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "application/x-ndjson");
  return (await response.text()).trimEnd().split("\n").map(JSON.parse);
}

test("preserves the SDK message and tool-result id after fragmented arguments", async (t) => {
  const { faux, calls, post } = await setup(t, { tokenSize: { min: 1, max: 1 } });
  faux.setResponses([
    fauxAssistantMessage([
      fauxThinking("Think privately."),
      fauxText("Checking."),
      fauxToolCall("find_tasks", { due: "overdue", text: 'A "quoted" task' }, { id: "call_1" }),
    ], { stopReason: "toolUse" }),
    (context) => {
      const result = context.messages.at(-1);
      assert.deepEqual(result, fixture.pi_tool_result_message);
      assert.equal(context.messages.at(-2).content.at(-1).id, result.toolCallId);
      assert.equal(context.messages[0].content, request.system);
      return fauxAssistantMessage("You have no overdue tasks.");
    },
  ]);
  const first = await lines(await post());
  const terminal = first.at(-1);
  assert.deepEqual(terminal, { type: "done", provider: "fake", message: await calls[0].stream.result() });
  assert.ok(calls[0].events.filter((event) => event === "toolcall_delta").length > 5);
  assert.deepEqual(terminal.message.content[2].arguments, { due: "overdue", text: 'A "quoted" task' });
  assert.equal(first.slice(0, -1).map((line) => line.delta).join(""), "Checking.");
  assert.ok(first.slice(0, -1).every((line) => line.type === "text"));
  const second = await lines(await post({
    ...request, messages: [...request.messages, terminal.message, fixture.pi_tool_result_message],
  }));
  assert.equal(second.at(-1).message.content[0].text, "You have no overdue tasks.");
});

test("rejects a mismatched provider and model before dispatch", async (t) => {
  const { faux, post } = await setup(t);
  const response = await post({ ...request, provider: "other" });
  assert.equal(response.status, 409);
  assert.equal(faux.state.callCount, 0);
});

test("maps provider errors before streaming and after text has started", async (t) => {
  const { faux, post } = await setup(t);
  faux.setResponses([
    fauxAssistantMessage([], { stopReason: "error", errorMessage: "HTTP 401, secret token" }),
    fauxAssistantMessage("A partial answer.", { stopReason: "error", errorMessage: "429, private account" }),
  ]);
  const early = await post();
  assert.equal(early.status, 502);
  assert.deepEqual(await early.json(), { detail: "The selected Pi provider rejected its credentials." });
  const late = await lines(await post());
  assert.equal(late.slice(0, -1).map((line) => line.delta).join(""), "A partial answer.");
  assert.deepEqual(late.at(-1), fixture.pi_line_error);
});

test("disconnect aborts the scripted provider's in-flight stream", async (t) => {
  const { faux, calls, post } = await setup(t, { tokensPerSecond: 30 });
  faux.setResponses([fauxAssistantMessage("Slow text. ".repeat(300))]);
  const controller = new AbortController();
  const response = await post(request, controller.signal);
  const reader = response.body.getReader();
  assert.match(Buffer.from((await reader.read()).value).toString(), /"type":"text"/);
  controller.abort();
  assert.equal((await calls[0].stream.result()).stopReason, "aborted");
});
