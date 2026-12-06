import { execFileSync } from "node:child_process"

import { COMPOSE_FILE, COMPOSE_PROJECT, assertIsolatedStack } from "./env"

export interface SeedData {
  users: { owner: { id: number; username: string }; other: { id: number; username: string } }
  owner: {
    labels: Record<string, number>
    projects: Record<string, number>
    tasks: Record<string, number>
  }
  other: { projects: Record<string, number>; tasks: Record<string, number> }
  notifications: number[]
}

/** Wipes and recreates fixtures inside the isolated e2e backend container. */
export function reseed(): SeedData {
  assertIsolatedStack()
  const output = execFileSync(
    "docker",
    ["compose", "-p", COMPOSE_PROJECT, "-f", COMPOSE_FILE, "exec", "-T", "backend", "python", "-m", "e2e_seed"],
    { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
  )
  const lastLine = output.trim().split("\n").pop() ?? ""
  return JSON.parse(lastLine) as SeedData
}
