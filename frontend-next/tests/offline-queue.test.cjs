const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const ts = require("typescript")

const root = path.resolve(__dirname, "..")
const compiled = ts.transpileModule(fs.readFileSync(path.join(root, "src/lib/offline-queue-core.ts"), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText
const module_ = { exports: {} }
vm.runInNewContext(compiled, { module: module_, exports: module_.exports })
const core = module_.exports

test("classifies task mutation endpoints", () => {
  assert.deepEqual({ ...core.classifyMutation("POST", "/v1/tasks") }, { kind: "create" })
  assert.deepEqual({ ...core.classifyMutation("patch", "/v1/tasks/12") }, { kind: "patch", taskId: 12 })
  assert.deepEqual({ ...core.classifyMutation("DELETE", "/v1/tasks/12?x=1") }, { kind: "delete", taskId: 12 })
  assert.deepEqual({ ...core.classifyMutation("POST", "/v1/tasks/12/move") }, { kind: "move", taskId: 12 })
  assert.deepEqual({ ...core.classifyMutation("POST", "/v1/tasks/-3/restore") }, { kind: "restore", taskId: -3 })
  assert.deepEqual({ ...core.classifyMutation("POST", "/v1/tasks/bulk") }, { kind: "bulk" })
})

test("ignores non-queueable requests", () => {
  assert.equal(core.classifyMutation("GET", "/v1/tasks"), null)
  assert.equal(core.classifyMutation("GET", "/v1/tasks/1"), null)
  assert.equal(core.classifyMutation("PUT", "/v1/tasks/1"), null)
  assert.equal(core.classifyMutation("POST", "/v1/tasks/1/comments"), null)
  assert.equal(core.classifyMutation("PATCH", "/v1/projects/1"), null)
  assert.equal(core.classifyMutation("POST", "/v1/auth/login"), null)
})

test("temp ids are negative and decreasing", () => {
  assert.equal(core.nextTempId(undefined), -1)
  assert.equal(core.nextTempId(null), -1)
  assert.equal(core.nextTempId(-1), -2)
  assert.equal(core.nextTempId(-7), -8)
  assert.equal(core.nextTempId(5), -1)
})

test("detects temp id references", () => {
  assert.equal(core.referencesTempId("/v1/tasks/-2", "PATCH", "{}"), true)
  assert.equal(core.referencesTempId("/v1/tasks/4", "PATCH", "{}"), false)
  assert.equal(core.referencesTempId("/v1/tasks/bulk", "POST", JSON.stringify({ task_ids: [3, -1], action: "complete" })), true)
  assert.equal(core.referencesTempId("/v1/tasks/bulk", "POST", JSON.stringify({ task_ids: [3], action: "complete" })), false)
})

test("rewrites temp ids in endpoints and bodies", () => {
  const patch = { method: "PATCH", endpoint: "/v1/tasks/-2", body: "{\"content\":\"x\"}", headers: {}, createdAt: 1, taskId: -2 }
  const rewritten = core.rewriteTempId(patch, -2, 40)
  assert.equal(rewritten.endpoint, "/v1/tasks/40")
  assert.equal(rewritten.taskId, 40)
  const move = core.rewriteTempId({ ...patch, method: "POST", endpoint: "/v1/tasks/-2/move" }, -2, 40)
  assert.equal(move.endpoint, "/v1/tasks/40/move")
  const bulk = core.rewriteTempId(
    { method: "POST", endpoint: "/v1/tasks/bulk", body: JSON.stringify({ task_ids: [3, -2], action: "delete" }), headers: {}, createdAt: 1 },
    -2,
    40,
  )
  assert.deepEqual(JSON.parse(bulk.body).task_ids, [3, 40])
  const other = core.rewriteTempId({ ...patch, endpoint: "/v1/tasks/-5", taskId: -5 }, -2, 40)
  assert.equal(other.endpoint, "/v1/tasks/-5")
})

test("backoff doubles and caps at five minutes", () => {
  assert.deepEqual([0, 1, 2, 3].map(core.backoffDelayMs), [1000, 2000, 4000, 8000])
  assert.equal(core.backoffDelayMs(9), 300000)
  assert.equal(core.backoffDelayMs(100), 300000)
  assert.equal(core.backoffDelayMs(-1), 1000)
})

test("synthetic responses match the queued mutation", () => {
  const now = "2026-12-06T10:00:00.000Z"
  const created = core.syntheticResult("create", { body: JSON.stringify({ content: "Buy milk", project_id: 2 }), tempId: -4, now })
  assert.equal(created.status, 202)
  assert.equal(created.body.id, -4)
  assert.equal(created.body.content, "Buy milk")
  assert.equal(created.body.project_id, 2)
  assert.equal(created.body.status, "pending")
  assert.deepEqual([...created.body.labels], [])
  assert.deepEqual([...created.body.reminders], [])
  assert.equal(created.body.is_favorite, false)
  assert.equal(created.body.created_at, now)
  assert.equal(created.body.updated_at, now)

  const patched = core.syntheticResult("patch", { body: JSON.stringify({ content: "New" }), lastTask: { id: 9, content: "Old", updated_at: "t0" }, taskId: 9 })
  assert.equal(patched.status, 202)
  assert.equal(patched.body.content, "New")
  assert.equal(patched.body.updated_at, "t0")
  const bare = core.syntheticResult("patch", { body: JSON.stringify({ content: "New" }), taskId: 9 })
  assert.equal(bare.body.id, 9)

  for (const kind of ["delete", "move", "restore"]) {
    assert.deepEqual({ ...core.syntheticResult(kind, {}).body }, { ok: true, queued: true })
  }
  const bulk = core.syntheticResult("bulk", {})
  assert.equal(bulk.status, 202)
  assert.deepEqual([...bulk.body.updated], [])
  assert.deepEqual([...bulk.body.failed], [])
})

test("synthetic move and restore return a task when a snapshot exists", () => {
  const task = { id: 9, content: "A", bucket_id: 1, kanban_position: 1, deleted_at: "x" }
  const moved = core.syntheticResult("move", { body: JSON.stringify({ bucket_id: 3, kanban_position: 2.5 }), lastTask: task })
  assert.equal(moved.body.bucket_id, 3)
  assert.equal(moved.body.kanban_position, 2.5)
  assert.equal(moved.body.content, "A")
  assert.equal(core.syntheticResult("restore", { lastTask: task }).body.deleted_at, null)
  assert.deepEqual({ ...core.syntheticResult("move", {}).body }, { ok: true, queued: true })
})

test("refreshes later PATCH preconditions after a server update", () => {
  const entries = [
    { method: "PATCH", endpoint: "/v1/tasks/9", body: "{}", headers: { "If-Unmodified-Since": "old" }, createdAt: 1 },
    { method: "PATCH", endpoint: "/v1/tasks/8", body: "{}", headers: { "If-Unmodified-Since": "old" }, createdAt: 1 },
    { method: "PATCH", endpoint: "/v1/tasks/9", body: "{}", headers: {}, createdAt: 1 },
  ]
  const changed = core.refreshPatchPreconditions(entries, { id: 9, updated_at: "new" })
  assert.equal(changed.length, 1)
  assert.equal(changed[0].headers["If-Unmodified-Since"], "new")
})

test("error detail and retry policy", () => {
  assert.equal(core.errorDetail({ detail: "Nope" }), "Nope")
  assert.equal(core.errorDetail({ detail: [{ msg: "bad field" }] }), "bad field")
  assert.equal(core.errorDetail(null, "fallback"), "fallback")
  assert.equal(core.shouldRetryStatus(503), true)
  assert.equal(core.shouldRetryStatus(401), true)
  assert.equal(core.shouldRetryStatus(404), false)
  assert.equal(core.shouldRetryStatus(412), false)
  assert.equal(core.isNetworkError(new TypeError("Failed to fetch")), true)
  assert.equal(core.isNetworkError(new Error("x")), false)
})

test("reconciles temp tasks with the synced task", () => {
  const tasks = [{ id: -1, content: "temp" }, { id: 5, content: "other" }]
  const next = core.reconcileSyncedTask(tasks, { tempId: -1, task: { id: 77, content: "real" } })
  assert.deepEqual(next.map((task) => task.id), [77, 5])
  const updated = core.reconcileSyncedTask(tasks, { task: { id: 5, content: "server" } })
  assert.equal(updated[1].content, "server")
  assert.equal(core.reconcileSyncedTask(tasks, { task: { id: 99, content: "absent" } }), tasks)
})
