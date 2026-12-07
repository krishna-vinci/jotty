const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const ts = require("typescript")

const root = path.resolve(__dirname, "..")

function load(file, globals = {}) {
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText
  const module_ = { exports: {} }
  vm.runInNewContext(compiled, { module: module_, exports: module_.exports, Uint8Array, Math, JSON, Date, Set, ...globals })
  return module_.exports
}

const stream = load("src/lib/chat-stream.ts")
const markdown = load("src/lib/chat-markdown.ts", { URL })
const fixtures = JSON.parse(fs.readFileSync(path.join(root, "../docs/superpowers/specs/2026-12-07-ai-chat-fixtures.json"), "utf8"))
const plain = (value) => JSON.parse(JSON.stringify(value))

function sse(events, eol = "\n") {
  return events.map((event) => `data: ${JSON.stringify(event)}${eol}${eol}`).join("")
}

test("parses the fixture turn from a single chunk", () => {
  const parse = stream.createSseParser()
  assert.deepEqual(plain(parse(sse(fixtures.sse_turn))), fixtures.sse_turn)
})

test("parses events split at every byte offset", () => {
  const text = sse(fixtures.sse_turn)
  for (let cut = 1; cut < text.length; cut += 7) {
    const parse = stream.createSseParser()
    const events = [...parse(text.slice(0, cut)), ...parse(text.slice(cut))]
    assert.equal(events.length, fixtures.sse_turn.length)
  }
})

test("handles CRLF, comments, missing space and bad json", () => {
  const parse = stream.createSseParser()
  const crlf = sse([{ type: "text", delta: "a" }], "\r\n")
  assert.deepEqual(plain(parse(`: keepalive\r\n\r\n${crlf}data:{"type":"text","delta":"b"}\r\n\r\ndata: nope\r\n\r\n`)), [
    { type: "text", delta: "a" },
    { type: "text", delta: "b" },
  ])
  assert.deepEqual(plain(parse('data: {"type":"text",')), [])
  assert.deepEqual(plain(parse('"delta":"c"}\n\n')), [{ type: "text", delta: "c" }])
})

test("reducer builds a turn and replaces it with the persisted message", () => {
  const optimistic = { id: -2, turn_id: fixtures.sse_turn[0].user_message.turn_id, role: "user", text: "Move the report to Friday", status: "done", local: true }
  let messages = [optimistic]
  for (const event of fixtures.sse_turn.slice(0, 3)) messages = stream.reduceStreamEvent(messages, event)
  assert.equal(messages.length, 2)
  assert.equal(messages[0].id, 10)
  assert.equal(messages[0].local, undefined)
  assert.equal(messages[1].toolLabel, null)
  assert.equal(messages[1].text, "Here is the change to [Write report](/tasks/5).")
  messages = stream.reduceStreamEvent(messages, fixtures.sse_turn[3])
  assert.equal(messages.length, 2)
  assert.equal(messages[1].status, "done")
  assert.equal(messages[1].proposal.id, 3)
})

test("reducer shows the tool label and clears it on text", () => {
  const start = fixtures.sse_turn[0]
  let messages = stream.reduceStreamEvent([], start)
  messages = stream.reduceStreamEvent(messages, fixtures.sse_turn[1])
  assert.equal(messages[1].toolLabel, "Looking through your tasks")
  messages = stream.reduceStreamEvent(messages, { type: "text", delta: "Hi" })
  assert.equal(messages[1].toolLabel, null)
})

test("a new proposal supersedes older pending ones; stop marks the reply stopped", () => {
  const older = { id: 1, role: "assistant", turn_id: "t0", status: "done", proposal: { id: 1, status: "pending" } }
  const result = stream.reduceStreamEvent([older], fixtures.sse_turn[3])
  assert.equal(result[0].proposal.status, "superseded")
  assert.equal(result[1].proposal.status, "pending")
  const running = stream.reduceStreamEvent([], fixtures.sse_turn[0])
  const stopped = stream.markRunningStopped(running)
  assert.equal(stopped[1].status, "stopped")
  assert.equal(stopped[0].status, "done")
})

test("turn ids are uuids with and without randomUUID", () => {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  const lan = load("src/lib/chat-stream.ts", { globalThis: {} })
  assert.match(lan.newTurnId(), uuid)
  assert.notEqual(lan.newTurnId(), lan.newTurnId())
  const native = load("src/lib/chat-stream.ts", { globalThis: { crypto: { randomUUID: () => "fixed" } } })
  assert.equal(native.newTurnId(), "fixed")
})

const rows = [
  { key: "p", parent_key: null, kind: "create", available: true, in_new_project: true, changes: [] },
  { key: "p.1", parent_key: "p", kind: "create", available: true, in_new_project: true, changes: [] },
  { key: "p.2", parent_key: "p", kind: "create", available: true, in_new_project: true, changes: [] },
  { key: "u1", parent_key: null, kind: "update", available: true, in_new_project: false, changes: [] },
  { key: "u2", parent_key: null, kind: "update", available: true, in_new_project: false, changes: [] },
  { key: "d1", parent_key: null, kind: "delete", available: true, in_new_project: false, changes: [] },
  { key: "x", parent_key: null, kind: "update", available: false, in_new_project: false, changes: [] },
]

test("selection rules: parent and child, unavailable rows", () => {
  const all = stream.defaultSelection(rows)
  assert.deepEqual([...all], ["p", "p.1", "p.2", "u1", "u2", "d1"])
  const withoutParent = stream.toggleRow(rows, all, "p")
  assert.deepEqual([...withoutParent], ["u1", "u2", "d1"])
  const childOnly = stream.toggleRow(rows, withoutParent, "p.2")
  assert.deepEqual([...childOnly].sort(), ["d1", "p", "p.2", "u1", "u2"])
  assert.deepEqual([...stream.toggleRow(rows, withoutParent, "p")].sort(), [...all].sort())
  const dropChild = stream.toggleRow(rows, all, "p.1")
  assert.ok(dropChild.has("p") && !dropChild.has("p.1"))
  assert.equal(stream.toggleRow(rows, all, "x"), all)
  assert.deepEqual(stream.selectedKeys(rows, new Set(["d1", "p", "x"])), ["p", "d1"])
})

test("apply button states the real effects of the selection", () => {
  const proposal = { new_project: { name: "Home" }, rows }
  const label = (keys) => stream.applyLabel(proposal, new Set(keys))
  assert.equal(label(["p", "p.1", "p.2"]), "Create 1 project and 3 tasks")
  assert.equal(label(["p", "p.1", "p.2", "u1", "u2"]), "Create 1 project and 3 tasks, update 2 tasks")
  assert.equal(label(["u1", "u2"]), "Update 2 tasks")
  assert.equal(label(["u1"]), "Update 1 task")
  assert.equal(label(["d1"]), "Move 1 task to Trash")
  assert.equal(label(["u1", "d1"]), "Update 1 task, move 1 task to Trash")
  assert.equal(label([]), "Nothing selected")
  const noProject = { new_project: null, rows: fixtures.proposal_create_rows }
  assert.equal(stream.applyLabel(noProject, new Set(["a1", "a1.1"])), "Create 2 tasks")
  assert.equal(stream.applyLabel({ new_project: { name: "Home" }, rows: fixtures.proposal_create_rows }, new Set(["a1", "a1.1"])), "Create 1 project and 2 tasks")
})

test("change values are readable", () => {
  const format = (iso) => `fmt(${iso})`
  assert.equal(stream.fieldLabel("due_date"), "Due date")
  assert.equal(stream.fieldLabel("repeat_rule"), "Repeats")
  assert.equal(stream.formatChangeValue("due_date", "2026-12-09T03:30:00Z", format), "fmt(2026-12-09T03:30:00Z)")
  assert.equal(stream.formatChangeValue("due_date", null, format), "none")
  assert.equal(stream.formatChangeValue("status", "pending", format), "Open")
  assert.equal(stream.formatChangeValue("priority", 3, format), "P3 Important")
  assert.equal(stream.formatChangeValue("reminders", ["2026-12-09T03:30:00Z"], format), "fmt(2026-12-09T03:30:00Z)")
  assert.equal(stream.formatChangeValue("labels", ["a", "b"], format), "a, b")
})

test("markdown renders the small subset", () => {
  const blocks = plain(markdown.parseMarkdown("Intro **bold** and *it* and `code`.\n\n- one\n- two\n\n1. first\n2. second"))
  assert.equal(blocks.length, 3)
  assert.deepEqual(blocks[0].children.map((node) => node.type), ["text", "strong", "text", "em", "text", "code", "text"])
  assert.deepEqual(blocks[1], { type: "list", ordered: false, start: 1, items: [[{ type: "text", text: "one" }], [{ type: "text", text: "two" }]] })
  assert.equal(blocks[2].ordered, true)
})

test("markdown keeps only http(s) and in-app task or project links", () => {
  const links = (text) => plain(markdown.parseInline(text)).filter((node) => node.type === "link")
  assert.deepEqual(links("[Write report](/tasks/5)"), [{ type: "link", href: "/tasks/5", external: false, text: "Write report" }])
  assert.equal(links("[Home](/projects/12)").length, 1)
  assert.equal(links("[site](https://example.com/a)")[0].external, true)
  assert.equal(links("[site](http://192.168.0.5:8000/x)").length, 1)
  for (const bad of [
    "[x](javascript:alert(1))",
    "[x](JaVaScRiPt:alert(1))",
    "[x](data:text/html,hi)",
    "[x](//evil.example/a)",
    "[x](/settings/trash)",
    "[x](/tasks/5/../../admin)",
    "[x](/tasks/abc)",
    "[x](mailto:a@b.c)",
    "[x](ftp://example.com)",
  ]) {
    assert.equal(links(bad).length, 0, bad)
  }
  assert.deepEqual(plain(markdown.parseInline("[x](javascript:alert(1))")), [{ type: "text", text: "x" }])
})

test("markdown never produces html or images", () => {
  const blocks = plain(markdown.parseMarkdown('<img src=x onerror=alert(1)> ![pic](https://e.com/a.png)'))
  assert.equal(JSON.stringify(blocks).includes('"img"'), false)
  const text = blocks[0].children.map((node) => node.text ?? node.href ?? "").join("")
  assert.ok(text.includes("<img src=x onerror=alert(1)>"))
})

test("numbered items split by notes or blank lines keep their own numbers", () => {
  const blocks = plain(markdown.parseMarkdown("1. first\n\n2. second\nwhy it matters\n3. third"))
  assert.deepEqual(blocks.filter((block) => block.type === "list").map((block) => block.start), [1, 2, 3])
})
