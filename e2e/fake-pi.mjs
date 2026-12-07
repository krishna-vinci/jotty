import { createServer } from "node:http";

const provider = "fake";
const model = "fixture-model";
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost };

const server = createServer(async (request, response) => {
  function send(status, body) {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  }

  if (request.method === "GET" && request.url === "/health") return send(200, { status: "ok" });
  if (request.method === "GET" && request.url === "/models") {
    return send(200, { model: `${provider}/${model}`, models: [`${provider}/${model}`], context_window: 128_000 });
  }
  if (request.method !== "POST" || request.url !== "/chat") return send(404, { detail: "Not found." });

  let payload;
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    if (!response.destroyed) send(400, { detail: "Invalid Pi request." });
    return;
  }
  if (payload.provider !== provider || payload.model !== model) {
    return send(409, { detail: "The selected Pi model is unavailable." });
  }

  const user = payload.messages.findLast((message) => message.role === "user");
  const last = payload.messages.at(-1);
  const text = user.content;
  const keyword = text.toLowerCase();
  response.writeHead(200, { "Content-Type": "application/x-ndjson" });
  const line = (value) => response.write(JSON.stringify(value) + "\n");
  const delta = (value) => line({ type: "text", delta: value });
  const complete = (content, stopReason = "stop") => {
    line({ type: "done", provider, message: {
      role: "assistant", content, api: "faux", provider, model, usage, stopReason, timestamp: Date.now(),
    } });
    response.end();
  };
  const say = (answer, name, args) => {
    const content = [{ type: "text", text: answer }];
    delta(answer);
    if (name) content.push({ type: "toolCall", id: `call_${name}`, name, arguments: args });
    complete(content, name ? "toolUse" : "stop");
  };

  if (keyword.includes("slow")) {
    let count = 0;
    const interval = setInterval(() => {
      delta("Still working. ");
      if (++count === 100) {
        clearInterval(interval);
        complete([{ type: "text", text: "Still working. ".repeat(count) }]);
      }
    }, 200);
    response.on("close", () => clearInterval(interval));
  } else if (keyword.includes("fail")) {
    line({ type: "error", detail: "The selected Pi provider has hit a usage limit." });
    response.end();
  } else if (keyword.includes("plan project")) {
    say("I’ve prepared a project plan.", "propose_changes", {
      summary: "Plan the kitchen repaint",
      new_project: { name: "Home" },
      actions: [{
        kind: "create_task", title: "Repaint kitchen", in_new_project: true, priority: 3,
        subtasks: ["Buy paint", "Prep walls"],
      }],
    });
  } else if (["overdue", "move", "delete"].some((word) => keyword.includes(word))) {
    const overdue = keyword.includes("overdue");
    if (last.role === "user") {
      say("I’ll check your tasks. ", "find_tasks", overdue ? { due: "overdue" } : {});
      return;
    }
    const tasks = JSON.parse(last.content[0].text).tasks ?? [];
    const task = tasks[0];
    if (!keyword.includes("move") && !keyword.includes("delete")) {
      say(task ? `Overdue: ${tasks.map((item) => `[${item.title}](/tasks/${item.id})`).join(", ")}.`
        : "You have no overdue tasks.");
    } else if (!task) {
      say("I couldn’t find a task to change.");
    } else if (keyword.includes("move")) {
      say(`Here is the change to [${task.title}](/tasks/${task.id}).`, "propose_changes", {
        summary: "Reschedule the tasks",
        actions: tasks.slice(0, 2).map((item) => ({ kind: "update_task", task_id: item.id, due: "2099-12-11" })),
      });
    } else {
      say(`I’ve prepared a proposal to trash [${task.title}](/tasks/${task.id}).`, "propose_changes", {
        summary: "Move the task to Trash", actions: [{ kind: "delete_task", task_id: task.id }],
      });
    }
  } else {
    say(`You said: ${text}`);
  }
});

server.listen(8787, "0.0.0.0");
