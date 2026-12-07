const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const ts = require("typescript")

const root = path.resolve(__dirname, "..")

function load(file) {
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText
  const module_ = { exports: {} }
  vm.runInNewContext(compiled, { module: module_, exports: module_.exports })
  return module_.exports
}

const completed = load("src/lib/completed-tasks.ts")
const kanban = load("src/components/project-views/kanban-utils.ts")

let nextId = 1
function task(fields = {}) {
  return { id: nextId++, status: "pending", parent_id: null, updated_at: "2026-01-01T00:00:00Z", ...fields }
}
const ids = (list) => Array.from(list, (item) => item.id)

test("splits open and completed tasks and keeps open tasks first", () => {
  const a = task({ id: 1 })
  const b = task({ id: 2, status: "completed" })
  const c = task({ id: 3, status: "draft" })
  const split = completed.splitCompleted([b, a, c], false)
  assert.deepEqual(ids(split.open), [1, 3])
  assert.deepEqual(ids(split.completed), [2])
})

test("completed tasks are ordered by updated_at descending, nulls last, then id descending", () => {
  const list = [
    task({ id: 10, status: "completed", updated_at: "2026-01-01T00:00:00Z" }),
    task({ id: 11, status: "completed", updated_at: "2026-03-01T00:00:00Z" }),
    task({ id: 12, status: "completed", updated_at: null }),
    task({ id: 13, status: "completed", updated_at: "2026-01-01T00:00:00Z" }),
    task({ id: 14, status: "completed", updated_at: "2026-02-01T00:00:00" }),
    task({ id: 15, status: "completed", updated_at: null }),
  ]
  assert.deepEqual(ids(completed.splitCompleted(list, false).completed), [11, 14, 13, 10, 15, 12])
})

test("an open task always stays in the open list even when its parent is completed", () => {
  const parent = task({ id: 20, status: "completed" })
  const child = task({ id: 21, parent_id: 20 })
  const split = completed.splitCompleted([parent, child])
  assert.deepEqual(ids(split.open), [21])
  assert.deepEqual(ids(split.completed), [20])
})

test("a completed child of an open parent stays in the open list and is not counted", () => {
  const parent = task({ id: 30 })
  const doneChild = task({ id: 31, status: "completed", parent_id: 30 })
  const doneGrandchild = task({ id: 32, status: "completed", parent_id: 31 })
  const orphan = task({ id: 33, status: "completed", parent_id: 999 })
  const split = completed.splitCompleted([parent, doneChild, doneGrandchild, orphan])
  assert.deepEqual(ids(split.open), [30, 31])
  assert.deepEqual(ids(split.completed).sort(), [32, 33])
})

test("flat lists do not attach completed children", () => {
  const parent = task({ id: 40 })
  const doneChild = task({ id: 41, status: "completed", parent_id: 40 })
  const split = completed.splitCompleted([parent, doneChild], false)
  assert.deepEqual(ids(split.open), [40])
  assert.deepEqual(ids(split.completed), [41])
})

test("a task is never its own parent", () => {
  const looped = task({ id: 50, status: "completed", parent_id: 50 })
  assert.deepEqual(ids(completed.splitCompleted([looped]).completed), [50])
})

test("page size is 20", () => {
  assert.equal(completed.COMPLETED_PAGE_SIZE, 20)
})

test("only a done column is limited, to its last ten cards", () => {
  const column = Array.from({ length: 14 }, (_, index) => index + 1)
  const plain = kanban.limitColumn(column, false, false)
  assert.deepEqual([[...plain.shown], plain.hidden], [column, 0])
  const limited = kanban.limitColumn(column, true, false)
  assert.deepEqual([...limited.shown], [5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
  assert.equal(limited.hidden, 4)
  assert.equal(kanban.limitColumn(column, true, true).hidden, 0)
  assert.equal(kanban.limitColumn(column.slice(0, 10), true, false).hidden, 0)
})

test("kanban order is position then id, with unpositioned cards last", () => {
  const list = [
    task({ id: 3, kanban_position: 2048 }),
    task({ id: 2, kanban_position: 1024 }),
    task({ id: 1, kanban_position: 1024 }),
    task({ id: 4, kanban_position: null }),
  ]
  assert.deepEqual(ids(kanban.sortByPosition(list)), [1, 2, 3, 4])
})

test("drops are computed against the full ordered column", () => {
  const positions = new Map([[1, 1024], [2, 2048], [3, 3072], [4, 4096]])
  const positionOf = (id) => positions.get(id)
  const column = [1, 2, 3, 4]

  // Between two cards.
  assert.equal(kanban.dropPosition([1, 9, 2, 3, 4], 9, positionOf, column), 1536)
  // Before the first displayed card of a limited column: the hidden card before it is the neighbour.
  assert.equal(kanban.dropPosition([1, 2, 9, 3, 4], 9, positionOf, column), 2560)
  // Drop on the column background appends after the real last card.
  assert.equal(kanban.dropPosition([1, 2, 3, 4, 9], 9, positionOf, column), 5120)
  // The real last card is used even when a filter hides it from the displayed ids.
  assert.equal(kanban.dropPosition([1, 2, 9], 9, positionOf, column), 5120)
  // Moving the last card of the column to the end does not count itself as the neighbour.
  assert.equal(kanban.dropPosition([1, 2, 3, 4], 4, positionOf, column), 3072 + 1024)
  // Dropping first and into an empty column.
  assert.equal(kanban.dropPosition([9, 1], 9, positionOf, column), 0)
  assert.equal(kanban.dropPosition([9], 9, positionOf, []), 1024)
})
