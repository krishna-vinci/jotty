"use client"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useState } from "react"
import { useRouter } from "next/navigation"
import Image from "next/image"

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"div">) {
  const [mode, setMode] = useState<"login" | "signup">("login")
  const [identifier, setIdentifier] = useState("")
  const [username, setUsername] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [rememberDevice, setRememberDevice] = useState(false)
  const [passcode, setPasscode] = useState("")
  const [partialToken, setPartialToken] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const router = useRouter()

  const apiUrl = process.env.NEXT_PUBLIC_API_URL || "/api"

  const readResponseBody = async (res: Response) => {
    const contentType = res.headers.get("content-type") || ""

    if (contentType.includes("application/json")) {
      return res.json().catch(() => ({}))
    }

    return res.text().catch(() => "")
  }

  const finishLogin = () => {
    router.replace("/overview")
    router.refresh()
  }

  const loginWithCredentials = async (usernameValue: string, passwordValue: string) => {
    const res = await fetch(`/api/v1/auth/browser/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: usernameValue, password: passwordValue, remember_device: rememberDevice }),
    })

    const responseBody = await readResponseBody(res)

    if (!res.ok) {
      if (typeof responseBody === "object" && responseBody !== null && "detail" in responseBody) {
        throw new Error(String((responseBody as { detail?: unknown }).detail || res.statusText))
      }

      throw new Error(res.statusText || "Login failed")
    }

    if (typeof responseBody !== "object" || responseBody === null) {
      throw new Error("Unexpected login response from server")
    }

    if (responseBody.totp_required && responseBody.partial_token) {
      setPartialToken(String(responseBody.partial_token))
      setIsLoading(false)
      return
    }

    if (responseBody.signed_in !== true) {
      throw new Error("Unexpected login response from server")
    }

    finishLogin()
  }

  const loginWithTotp = async () => {
    if (!partialToken) {
      throw new Error("Missing TOTP session")
    }

    const res = await fetch(`/api/v1/auth/browser/login/totp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ partial_token: partialToken, passcode }),
    })

    const responseBody = await readResponseBody(res)

    if (!res.ok) {
      if (typeof responseBody === "object" && responseBody !== null && "detail" in responseBody) {
        throw new Error(String((responseBody as { detail?: unknown }).detail || res.statusText))
      }

      throw new Error(res.statusText || "Verification failed")
    }

    if (typeof responseBody !== "object" || responseBody === null || responseBody.signed_in !== true) {
      throw new Error("Unexpected verification response from server")
    }

    finishLogin()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsLoading(true)
    setError(null)
    setSuccess(null)

    try {
      if (partialToken) {
        await loginWithTotp()
        return
      }

      if (mode === "signup") {
        const registerRes = await fetch(`${apiUrl}/v1/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, email, password }),
        })

        const registerBody = await readResponseBody(registerRes)

        if (!registerRes.ok) {
          if (typeof registerBody === "object" && registerBody !== null && "detail" in registerBody) {
            throw new Error(String((registerBody as { detail?: unknown }).detail || registerRes.statusText))
          }

          throw new Error(registerRes.statusText || "Sign up failed")
        }

        setSuccess("Account created. Signing you in...")
        await loginWithCredentials(username, password)
        return
      }

      await loginWithCredentials(identifier, password)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Login failed"
      setError(message)
      setIsLoading(false)
    }
  }

  return (
    <div className={cn("flex flex-col gap-6", className)} {...props}>
      <Card className="overflow-hidden">
        <CardContent className="grid p-0 md:grid-cols-2">
          <form className="p-6 md:p-8" onSubmit={handleSubmit}>
            <div className="flex flex-col gap-6">
              <div className="flex flex-col items-center text-center">
                <div className="mx-auto mb-4 h-12 w-12 rounded-xl bg-primary flex items-center justify-center">
                  <span className="text-xl font-bold text-primary-foreground">J</span>
                </div>
                <h1 className="text-2xl font-bold">
                  {mode === "login" ? "Welcome back" : "Create your account"}
                </h1>
                <p className="text-balance text-muted-foreground">
                  {mode === "login"
                    ? partialToken
                      ? "Enter the 6-digit code from your authenticator app"
                      : "Sign in with your username or email"
                    : "Sign up with a username, email, and password"}
                </p>
              </div>

              {error && (
                <div className="rounded-md bg-destructive/10 border border-destructive/30 px-4 py-3 text-sm text-destructive">
                  {error}
                </div>
              )}

              {success && (
                <div className="rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
                  {success}
                </div>
              )}

              {partialToken ? (
                <div className="grid gap-2">
                  <Label htmlFor="passcode">Authenticator code</Label>
                  <Input
                    id="passcode"
                    type="text"
                    inputMode="numeric"
                    placeholder="000000"
                    required
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  />
                </div>
              ) : mode === "signup" ? (
                <>
                  <div className="grid gap-2">
                    <Label htmlFor="username">Username</Label>
                    <Input
                      id="username"
                      type="text"
                      placeholder="yourname"
                      required
                      minLength={3}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="email">Email</Label>
                    <Input
                      id="email"
                      type="email"
                      placeholder="name@example.com"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                </>
              ) : (
                <div className="grid gap-2">
                  <Label htmlFor="identifier">Username or email</Label>
                  <Input
                    id="identifier"
                    type="text"
                    placeholder="admin or name@example.com"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                  />
                </div>
              )}

              {!partialToken ? (
                <div className="grid gap-2">
                  <div className="flex items-center">
                    <Label htmlFor="password">Password</Label>
                  </div>
                  <Input 
                    id="password" 
                    type="password" 
                    required 
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              ) : null}
              {!partialToken && (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0"
                    checked={rememberDevice}
                    onChange={(event) => setRememberDevice(event.target.checked)}
                  />
                  Keep me signed in on this device
                </label>
              )}
              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading
                  ? partialToken
                    ? "Verifying..."
                    : mode === "login"
                    ? "Signing in..."
                    : "Creating account..."
                  : partialToken
                    ? "Verify code"
                    : mode === "login"
                    ? "Login"
                    : "Sign up"}
              </Button>
              <div className="text-center text-sm">
                {partialToken ? (
                  <button
                    type="button"
                    className="underline underline-offset-4"
                    onClick={() => {
                      setPartialToken(null)
                      setPasscode("")
                      setError(null)
                    }}
                  >
                    Use another account
                  </button>
                ) : null}
              </div>
              {!partialToken ? (
                <div className="text-center text-sm">
                {mode === "login" ? "Don't have an account? " : "Already have an account? "}
                <button
                  type="button"
                  className="underline underline-offset-4"
                  onClick={() => {
                    setMode(mode === "login" ? "signup" : "login")
                    setError(null)
                    setSuccess(null)
                    setIsLoading(false)
                    setPartialToken(null)
                    setPasscode("")
                  }}
                >
                  {mode === "login" ? "Sign up" : "Login"}
                </button>
                </div>
              ) : null}
            </div>
          </form>
          <div className="relative hidden bg-muted md:block">
            <Image
              src="/placeholder.svg"
              alt="Image"
              fill
              className="absolute inset-0 h-full w-full object-cover dark:brightness-[0.2] dark:grayscale"
            />
          </div>
        </CardContent>
      </Card>
      <div className="text-balance text-center text-xs text-muted-foreground [&_a]:underline [&_a]:underline-offset-4 hover:[&_a]:text-primary">
        By clicking continue, you agree to our <a href="#">Terms of Service</a>{" "}
        and <a href="#">Privacy Policy</a>.
      </div>
    </div>
  )
}
