import path from "node:path"

export const COMPOSE_PROJECT = "jotty-e2e"
export const COMPOSE_FILE = path.resolve(__dirname, "../../../docker-compose.e2e.yml")

export const FRONTEND_PORT = process.env.E2E_FRONTEND_PORT || "8942"
export const BACKEND_PORT = process.env.E2E_BACKEND_PORT || "8941"
export const FRONTEND_URL = `http://localhost:${FRONTEND_PORT}`
export const BACKEND_URL = `http://localhost:${BACKEND_PORT}`

// Ports of the live stack. The suite refuses to run when pointed at them.
const FORBIDDEN_PORTS = ["8911", "8922"]

export function assertIsolatedStack() {
  for (const port of [FRONTEND_PORT, BACKEND_PORT]) {
    if (FORBIDDEN_PORTS.includes(port)) {
      throw new Error(`Refusing to run the e2e suite against live port ${port}`)
    }
  }
}

export const TELEGRAM_PORT = process.env.E2E_TELEGRAM_PORT || "8943"
export const TELEGRAM_URL = `http://127.0.0.1:${TELEGRAM_PORT}`

export type UserKey = "owner" | "other" | "admin"

// Throwaway credentials. They match e2e/.env.e2e.example and docker-compose.e2e.yml.
export const USERS: Record<UserKey, { username: string; password: string }> = {
  owner: {
    username: process.env.E2E_OWNER_USERNAME || "e2e-owner",
    password: process.env.E2E_OWNER_PASSWORD || "e2e-owner-pass-1",
  },
  other: {
    username: process.env.E2E_OTHER_USERNAME || "e2e-other",
    password: process.env.E2E_OTHER_PASSWORD || "e2e-other-pass-1",
  },
  // The instance administrator created by the backend from ADMIN_* in docker-compose.e2e.yml.
  admin: { username: "e2e-admin", password: "e2e-admin-pass-1" },
}

export const AUTH_DIR = path.resolve(__dirname, "../.auth")

export function authFile(user: UserKey) {
  return path.join(AUTH_DIR, `${user}.json`)
}
