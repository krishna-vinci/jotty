import { test } from "./support/fixtures"

// Relations UI (subtasks, blocks, Gantt arrows) lands in a separate branch.
// Fill these in once it is merged:
//   TODO add subtask: create a subtask from the task dialog and see it nested under the parent.
//   TODO link existing: link an existing task as a subtask or related task.
//   TODO block: mark one task as blocking another and see the blocked indicator.
//   TODO cycle error: linking a task that would form a cycle shows an error and changes nothing.
//   TODO gantt arrow: a blocking relation draws an arrow between the two bars in the Gantt view.
test.describe.skip("relations", () => {
  test("add subtask", async () => {})
  test("link existing task", async () => {})
  test("block another task", async () => {})
  test("cycle is rejected with an error", async () => {})
  test("gantt arrow between related tasks", async () => {})
})
