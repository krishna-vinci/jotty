import { randomUUID } from "node:crypto";
import { once } from "node:events";

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function providerError(detail, fallback) {
  if (/\b(?:401|403)\b|unauthori[sz]ed|invalid api key/i.test(detail)) {
    return new RequestError(502, "The selected Pi provider rejected its credentials.");
  }
  if (/\b429\b|rate limit|quota/i.test(detail)) {
    return new RequestError(502, "The selected Pi provider has hit a usage limit.");
  }
  return new RequestError(502, fallback);
}

export async function chat(body, response, runtime, models) {
  const { provider, model, system, messages, tools, max_tokens } = body ?? {};
  if (typeof provider !== "string" || typeof model !== "string" ||
      typeof system !== "string" || !Array.isArray(messages) || !Array.isArray(tools) ||
      !Number.isInteger(max_tokens) || max_tokens < 1 ||
      messages.some((message) => !["user", "assistant", "toolResult"].includes(message?.role)) ||
      tools.some((tool) => typeof tool?.name !== "string" || typeof tool.description !== "string" ||
        !tool.parameters || typeof tool.parameters !== "object")) {
    throw new RequestError(400, "Invalid chat request.");
  }

  const selected = models.find((candidate) => candidate.provider === provider && candidate.id === model);
  if (!selected) {
    throw new RequestError(409, "The selected Pi model is unavailable. Choose another model in Settings.");
  }

  const controller = new AbortController();
  const disconnect = () => controller.abort();
  response.once("close", disconnect);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(110_000)]);
  const fallback = "The selected Pi model could not finish chatting.";
  function begin() {
    if (!response.headersSent) {
      response.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" });
    }
  }

  try {
    if (response.destroyed) return;
    const stream = runtime.streamSimple(selected, { systemPrompt: system, messages, tools }, {
      maxTokens: Math.min(max_tokens, selected.maxTokens),
      reasoning: selected.reasoning ? "low" : undefined,
      sessionId: randomUUID(),
      signal,
    });
    const interrupted = new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    const consume = async () => {
      for await (const event of stream) {
        signal.throwIfAborted();
        if (event.type === "text_delta" && event.delta) {
          begin();
          const line = JSON.stringify({ type: "text", delta: event.delta }) + "\n";
          if (!response.write(line)) await once(response, "drain", { signal });
        }
      }
      return stream.result();
    };
    const message = await Promise.race([consume(), interrupted]);
    if (signal.aborted || !["stop", "toolUse"].includes(message.stopReason)) {
      throw providerError(message.errorMessage || "", fallback);
    }
    begin();
    response.end(JSON.stringify({ type: "done", provider, message }) + "\n");
  } catch (error) {
    if (controller.signal.aborted) return;
    const safe = error instanceof RequestError ? error : providerError(error?.message || "", fallback);
    if (!response.headersSent) throw safe;
    response.end(JSON.stringify({ type: "error", detail: safe.message }) + "\n");
  } finally {
    response.off("close", disconnect);
    controller.abort();
  }
}
