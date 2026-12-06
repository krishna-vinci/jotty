"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Copy, KeyRound, RefreshCw } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { fetchApiClient } from "@/lib/api-client"

type IntegrationSettings = {
  is_enabled: boolean
  write_enabled: boolean
}

type PersonalToken = {
  id: number
  name: string
  prefix: string
  created_at: string
  expires_at: string | null
  last_used_at: string | null
  revoked_at: string | null
}

type CreatedToken = PersonalToken & { token: string }

async function requireSuccess(response: Response, fallback: string) {
  if (response.ok) return
  const payload = await response.json().catch(() => null)
  throw new Error(typeof payload?.detail === "string" ? payload.detail : fallback)
}

function formatDate(value: string | null, fallback: string) {
  if (!value) return fallback
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? fallback : date.toLocaleString()
}

export default function ExternalApiSettingsPage() {
  const [savedSettings, setSavedSettings] = useState<IntegrationSettings | null>(null)
  const [settings, setSettings] = useState<IntegrationSettings | null>(null)
  const [tokens, setTokens] = useState<PersonalToken[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [saving, setSaving] = useState(false)
  const [settingsError, setSettingsError] = useState("")
  const [settingsMessage, setSettingsMessage] = useState("")
  const [name, setName] = useState("")
  const [expiresAt, setExpiresAt] = useState("")
  const [creating, setCreating] = useState(false)
  const [tokenError, setTokenError] = useState("")
  const [newToken, setNewToken] = useState<CreatedToken | null>(null)
  const [copyMessage, setCopyMessage] = useState("")
  const [confirmRevoke, setConfirmRevoke] = useState<number | null>(null)
  const [revoking, setRevoking] = useState<number | null>(null)
  const [endpoint, setEndpoint] = useState("/api/external")
  const tokenInput = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError("")
    try {
      const [settingsResponse, tokensResponse] = await Promise.all([
        fetchApiClient("/v1/integrations/settings", { cache: "no-store" }),
        fetchApiClient("/v1/integrations/tokens", { cache: "no-store" }),
      ])
      await requireSuccess(settingsResponse, "Could not load API settings.")
      await requireSuccess(tokensResponse, "Could not load personal tokens.")
      const loadedSettings = await settingsResponse.json() as IntegrationSettings
      setSettings(loadedSettings)
      setSavedSettings(loadedSettings)
      setTokens(await tokensResponse.json() as PersonalToken[])
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load API settings.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    setEndpoint(`${window.location.origin}/api/external`)
    void load()
  }, [load])

  const saveSettings = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!settings) return
    setSaving(true)
    setSettingsError("")
    setSettingsMessage("")
    try {
      const response = await fetchApiClient("/v1/integrations/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      })
      await requireSuccess(response, "Could not save API settings.")
      const updated = await response.json() as IntegrationSettings
      setSettings(updated)
      setSavedSettings(updated)
      setSettingsMessage("API access settings saved.")
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : "Could not save API settings.")
    } finally {
      setSaving(false)
    }
  }

  const createToken = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setTokenError("")
    const trimmedName = name.trim()
    if (!trimmedName) {
      setTokenError("Enter a name for this token.")
      return
    }
    const expiry = expiresAt ? new Date(expiresAt) : null
    if (expiry && (Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now())) {
      setTokenError("Choose an expiry date in the future.")
      return
    }
    setCreating(true)
    try {
      const response = await fetchApiClient("/v1/integrations/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmedName, expires_at: expiry?.toISOString() ?? null }),
      })
      await requireSuccess(response, "Could not create a personal token.")
      const created = await response.json() as CreatedToken
      const { token, ...metadata } = created
      setTokens((current) => [metadata, ...current])
      setNewToken({ ...metadata, token })
      setCopyMessage("")
      setName("")
      setExpiresAt("")
    } catch (error) {
      setTokenError(error instanceof Error ? error.message : "Could not create a personal token.")
    } finally {
      setCreating(false)
    }
  }

  const copyToken = async () => {
    if (!newToken) return
    try {
      await navigator.clipboard.writeText(newToken.token)
      setCopyMessage("Token copied. Store it somewhere safe before closing this message.")
    } catch {
      tokenInput.current?.focus()
      tokenInput.current?.select()
      setCopyMessage("Select the token above and copy it manually. Your browser could not copy it automatically.")
    }
  }

  const revokeToken = async (id: number) => {
    setRevoking(id)
    setTokenError("")
    try {
      const response = await fetchApiClient(`/v1/integrations/tokens/${id}`, { method: "DELETE" })
      await requireSuccess(response, "Could not revoke this token.")
      setTokens((current) => current.map((token) => token.id === id ? { ...token, revoked_at: new Date().toISOString() } : token))
      setConfirmRevoke(null)
      if (newToken?.id === id) setNewToken(null)
    } catch (error) {
      setTokenError(error instanceof Error ? error.message : "Could not revoke this token.")
    } finally {
      setRevoking(null)
    }
  }

  const settingsChanged = settings?.is_enabled !== savedSettings?.is_enabled || settings?.write_enabled !== savedSettings?.write_enabled

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold">External API</h1>
        <p className="mt-1 text-sm text-muted-foreground">Connect Jotty to assistants and other tools with personal access tokens.</p>
      </div>

      {loading ? (
        <div className="flex flex-col gap-4" role="status" aria-label="Loading external API settings">
          <Skeleton className="h-56 w-full" />
          <Skeleton className="h-72 w-full" />
          <span className="sr-only">Loading external API settings...</span>
        </div>
      ) : loadError ? (
        <Card>
          <CardHeader><CardTitle>API settings unavailable</CardTitle></CardHeader>
          <CardContent><p role="alert" className="text-sm text-destructive">{loadError}</p></CardContent>
          <CardFooter><Button variant="outline" onClick={() => void load()}><RefreshCw data-icon="inline-start" /> Try again</Button></CardFooter>
        </Card>
      ) : settings ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Access controls</CardTitle>
              <CardDescription>Tokens access the data available to your Jotty account. Both controls start disabled.</CardDescription>
            </CardHeader>
            <form onSubmit={(event) => void saveSettings(event)}>
              <CardContent className="flex flex-col gap-5">
                <label className="flex items-start gap-3">
                  <Checkbox
                    checked={settings.is_enabled}
                    disabled={saving}
                    onCheckedChange={(checked) => { setSettings({ ...settings, is_enabled: checked }); setSettingsMessage("") }}
                  />
                  <span className="flex flex-col gap-1">
                    <span className="text-sm font-medium">Enable external API</span>
                    <span className="text-sm text-muted-foreground">Allow your personal tokens to access Jotty. Disabling this pauses all token access.</span>
                  </span>
                </label>
                <label className="flex items-start gap-3">
                  <Checkbox
                    checked={settings.write_enabled}
                    disabled={saving || !settings.is_enabled}
                    onCheckedChange={(checked) => { setSettings({ ...settings, write_enabled: checked }); setSettingsMessage("") }}
                  />
                  <span className="flex flex-col gap-1">
                    <span className="text-sm font-medium">Allow changes through the API</span>
                    <span className="text-sm text-muted-foreground">Permit creating, updating, and deleting data. Leave off for read-only access.</span>
                  </span>
                </label>
                <p className="text-sm text-muted-foreground">
                  Saved access: {savedSettings?.is_enabled ? savedSettings.write_enabled ? "enabled, including changes" : "enabled, read only" : "disabled"}.
                  {settingsChanged ? " You have unsaved changes." : ""}
                </p>
                {settingsError ? <p role="alert" className="text-sm text-destructive">{settingsError}</p> : null}
                {settingsMessage ? <p role="status" className="text-sm text-muted-foreground">{settingsMessage}</p> : null}
              </CardContent>
              <CardFooter><Button type="submit" disabled={saving || !settingsChanged}>{saving ? "Saving..." : "Save access settings"}</Button></CardFooter>
            </form>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Personal tokens</CardTitle>
              <CardDescription>Create a separate token for each connection. Anyone with a token can access your account through the API when enabled.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-6">
              {newToken ? (
                <section className="flex flex-col gap-3 rounded-lg border p-4" aria-labelledby="new-token-heading">
                  <h2 id="new-token-heading" className="text-sm font-semibold">Save your new token</h2>
                  <p className="text-sm text-muted-foreground">This is the only time the full token is shown. Copy it now; it cannot be retrieved after you leave this page or dismiss it.</p>
                  <Label htmlFor="new-personal-token">Token for {newToken.name}</Label>
                  <Input id="new-personal-token" ref={tokenInput} readOnly value={newToken.token} autoComplete="off" spellCheck={false} onFocus={(event) => event.target.select()} />
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={() => void copyToken()}><Copy data-icon="inline-start" /> Copy token</Button>
                    <Button variant="secondary" onClick={() => { setNewToken(null); setCopyMessage("") }}>I&apos;ve saved my token</Button>
                  </div>
                  <p role="status" className="text-sm text-muted-foreground">{copyMessage || "If copying is unavailable, select the token above and copy it manually."}</p>
                </section>
              ) : null}

              <form onSubmit={(event) => void createToken(event)} className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="token-name">Token name</Label>
                  <Input id="token-name" value={name} maxLength={100} required placeholder="For example, my assistant" autoComplete="off" disabled={creating || !!newToken} onChange={(event) => setName(event.target.value)} />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="token-expiry">Expiry date (optional)</Label>
                  <Input id="token-expiry" type="datetime-local" value={expiresAt} disabled={creating || !!newToken} onChange={(event) => setExpiresAt(event.target.value)} aria-describedby="token-expiry-help" />
                  <p id="token-expiry-help" className="text-xs text-muted-foreground">Uses your local time. Leave blank for a token with no expiry.</p>
                </div>
                <div><Button type="submit" disabled={creating || !!newToken || !name.trim()}><KeyRound data-icon="inline-start" />{creating ? "Creating..." : "Create token"}</Button></div>
              </form>
              {!savedSettings?.is_enabled ? <p className="text-sm text-muted-foreground">You can prepare a token now. It will work after you enable and save external API access.</p> : null}
              {tokenError ? <p role="alert" className="text-sm text-destructive">{tokenError}</p> : null}

              <Separator />
              {tokens.length === 0 ? (
                <p className="text-sm text-muted-foreground">No personal tokens yet. Create one above to connect an assistant or tool.</p>
              ) : (
                <ul className="flex flex-col gap-5" aria-label="Personal access tokens">
                  {tokens.map((token) => {
                    const expired = token.expires_at !== null && new Date(token.expires_at).getTime() <= Date.now()
                    return (
                      <li key={token.id} className="flex flex-col gap-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex min-w-0 flex-col gap-1">
                            <p className="break-words text-sm font-medium">{token.name}</p>
                            <p className="text-xs text-muted-foreground"><code>{token.prefix}…</code> · {token.revoked_at ? "Revoked" : expired ? "Expired" : "Active"}</p>
                          </div>
                          {!token.revoked_at && confirmRevoke !== token.id ? (
                            <Button variant="outline" size="sm" disabled={revoking !== null} onClick={() => setConfirmRevoke(token.id)}>Revoke</Button>
                          ) : null}
                        </div>
                        <dl className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
                          <div><dt>Created</dt><dd>{formatDate(token.created_at, "Unknown")}</dd></div>
                          <div><dt>Expires</dt><dd>{formatDate(token.expires_at, "No expiry")}</dd></div>
                          <div><dt>Last used</dt><dd>{formatDate(token.last_used_at, "Never")}</dd></div>
                        </dl>
                        {confirmRevoke === token.id ? (
                          <div className="flex flex-col gap-2">
                            <p className="text-sm">Revoke &quot;{token.name}&quot;? Any connection using it will lose access immediately.</p>
                            <div className="flex gap-2">
                              <Button variant="destructive" size="sm" disabled={revoking !== null} onClick={() => void revokeToken(token.id)}>{revoking === token.id ? "Revoking..." : "Revoke token"}</Button>
                              <Button variant="outline" size="sm" disabled={revoking !== null} onClick={() => setConfirmRevoke(null)}>Cancel</Button>
                            </div>
                          </div>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Connect an assistant</CardTitle>
              <CardDescription>Use the external API directly, or configure the Go MCP server to give an assistant access to Jotty.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="external-api-url">External API URL</Label>
                <Input id="external-api-url" readOnly value={endpoint} onFocus={(event) => event.target.select()} />
              </div>
              <p className="text-sm text-muted-foreground">Send your personal token as <code>Authorization: Bearer &lt;your-token&gt;</code>. For the Go MCP server, set:</p>
              <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs"><code>{`JOTTY_BASE_URL=${endpoint.replace(/\/api\/external$/, "")}\nJOTTY_API_TOKEN=<your-personal-token>\nJOTTY_MCP_LAYERS=1`}</code></pre>
              <p className="text-sm text-muted-foreground">The MCP server starts with reading tools. Set layers to <code>1,2</code> for changes and AI tools, or <code>1,2,3</code> for deletion and access management tools.</p>
              <p className="text-sm text-muted-foreground">Changes require both saved API controls above to be enabled. Revoking a token or disabling API access disconnects it immediately.</p>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  )
}
