import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { chat, providerError, RequestError } from "./chat.mjs";

const agentDir = process.env.PI_CODING_AGENT_DIR || "/pi-agent";
const selectionPath = join(process.env.PI_DRAFT_STATE_DIR || "/state", "model.json");
const runtime = await ModelRuntime.create({
  authPath: join(agentDir, "auth.json"),
  modelsPath: join(agentDir, "models.json"),
  modelsStorePath: join(agentDir, "models-store.json"),
  allowModelNetwork: false,
});
const modelKey = (model) => `${model.provider}/${model.id}`;

function configuredModels() {
  return runtime.getModels()
    .filter((model) => runtime.hasConfiguredAuth(model.provider)
      && runtime.getPhysicalModel(model.provider, model.id))
    .sort((a, b) => modelKey(a).localeCompare(modelKey(b)));
}

async function selectedModel() {
  try {
    return JSON.parse(await readFile(selectionPath, "utf8")).model;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function saveSelection(model) {
  const temporary = `${selectionPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify({ model }), { mode: 0o600, flag: "wx" });
    await rename(temporary, selectionPath);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function readBody(request, limit = 256_000) {
  const parts = [];
  let size = 0;
  const input = limit === 256_000 ? request : request.iterator({ destroyOnReturn: false });
  for await (const part of input) {
    size += part.length;
    if (size > limit) throw new RequestError(413, "Pi request is too large.");
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new RequestError(400, "Invalid Pi request.");
  }
}

async function draft(request) {
  const { system, prompt, max_tokens } = await readBody(request) ?? {};
  if (typeof system !== "string" || typeof prompt !== "string" ||
      !Number.isInteger(max_tokens) || max_tokens < 1) {
    throw new RequestError(400, "Invalid drafting request.");
  }
  const selected = await selectedModel();
  if (selected === null) return { answer: null };
  const model = configuredModels().find((candidate) => modelKey(candidate) === selected);
  if (!model) throw new RequestError(409, "The selected Pi model is unavailable. Choose another model in Settings.");
  // A single model call keeps task drafting free of agent tools and workspace access.
  const result = await runtime.completeSimple(model, {
    systemPrompt: system,
    messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
  }, {
    maxTokens: Math.min(max_tokens, model.maxTokens),
    reasoning: model.reasoning ? "low" : undefined,
    sessionId: randomUUID(),
    signal: AbortSignal.timeout(80_000),
  });
  const answer = result.content.filter((block) => block.type === "text").map((block) => block.text).join("").trim();
  if (["error", "aborted", "length"].includes(result.stopReason) || !answer) {
    throw providerError(result.errorMessage || "", "The selected Pi model could not finish drafting.");
  }
  return { answer };
}

const server = createServer(async (request, response) => {
  const send = (status, body) => {
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(body));
  };
  try {
    if (request.method === "GET" && request.url === "/health") {
      send(200, { status: "ok" });
    } else if (request.method === "GET" && request.url === "/models") {
      const selected = await selectedModel();
      const models = configuredModels();
      send(200, {
        model: selected,
        models: models.map(modelKey),
        context_window: models.find((model) => modelKey(model) === selected)?.contextWindow ?? null,
      });
    } else if (request.method === "PUT" && request.url === "/models") {
      const body = await readBody(request);
      if (!body || (body.model !== null &&
          !configuredModels().some((candidate) => modelKey(candidate) === body.model))) {
        throw new RequestError(422, "Choose a model from the configured Pi providers.");
      }
      await saveSelection(body.model);
      send(200, { model: body.model });
    } else if (request.method === "POST" && request.url === "/draft") {
      send(200, await draft(request));
    } else if (request.method === "POST" && request.url === "/chat") {
      await chat(await readBody(request, 1_000_000), response, runtime, configuredModels());
    } else {
      send(404, { detail: "Not found." });
    }
  } catch (error) {
    if (!(error instanceof RequestError)) console.error("Pi draft service error:", error.name);
    if (response.destroyed) return;
    send(error instanceof RequestError ? error.status : 502, {
      detail: error instanceof RequestError ? error.message : "Pi drafting service could not complete the request.",
    });
  }
});
server.listen(8787, "0.0.0.0");
