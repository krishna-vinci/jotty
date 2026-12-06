"use client"

import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { fetchApiClient } from "@/lib/api-client"

type DraftModels = {
  enabled: boolean
  default_model: string
  model: string | null
  models: string[]
}

const endpoint = "/v1/draft-models"
const serverDefault = "server-default"

async function responseError(response: Response): Promise<string> {
  const body = await response.json().catch(() => null)
  return typeof body?.detail === "string" ? body.detail : "Could not load or save the drafting model."
}

export default function ModelsSettingsPage() {
  const [settings, setSettings] = useState<DraftModels | null>(null)
  const [selected, setSelected] = useState(serverDefault)
  const [filter, setFilter] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")

  useEffect(() => {
    const controller = new AbortController()
    const load = async () => {
      try {
        const response = await fetchApiClient(endpoint, { signal: controller.signal })
        if (!response.ok) throw new Error(await responseError(response))
        const data = (await response.json()) as DraftModels
        setSettings(data)
        setSelected(data.model ?? serverDefault)
      } catch (problem) {
        if (!controller.signal.aborted) {
          setError(problem instanceof Error ? problem.message : "Could not load model settings.")
        }
      }
    }
    void load()
    return () => controller.abort()
  }, [])

  async function save() {
    if (!settings) return
    const model = selected === serverDefault ? null : selected
    setSaving(true)
    setError("")
    setMessage("")
    try {
      const response = await fetchApiClient(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model }),
      })
      if (!response.ok) throw new Error(await responseError(response))
      setSettings({ ...settings, model })
      setMessage("Drafting model saved.")
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the drafting model.")
    } finally {
      setSaving(false)
    }
  }

  const query = filter.trim().toLowerCase()
  const matches = settings?.models.filter((model) => model.toLowerCase().includes(query)) ?? []
  const unavailable = selected !== serverDefault && !settings?.models.includes(selected)
  const options = matches.includes(selected) || selected === serverDefault
    ? matches
    : [selected, ...matches]

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <h1 className="text-2xl font-bold">Models</h1>
      <Card>
        <CardHeader>
          <CardTitle>Task drafting</CardTitle>
          <CardDescription>Choose which model turns voice transcripts and text dumps into editable tasks.</CardDescription>
        </CardHeader>
        <CardContent>
          {!settings && !error && <p role="status" className="text-sm text-muted-foreground">Loading models…</p>}
          {settings && !settings.enabled && (
            <p className="text-sm text-muted-foreground">
              Pi is disabled on this server. Jotty uses {settings.default_model} for drafting.
            </p>
          )}
          {settings?.enabled && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="model-filter">Search Pi models</Label>
                <Input id="model-filter" value={filter} onChange={(event) => setFilter(event.target.value)}
                  placeholder="Provider or model name" />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="drafting-model">Drafting model</Label>
                <Select value={selected} onValueChange={(value) => {
                  if (value !== null) setSelected(value)
                  setMessage("")
                }} disabled={saving}>
                  <SelectTrigger id="drafting-model" className="w-full min-w-0">
                    <SelectValue>{selected === serverDefault ? "Server default" : selected}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value={serverDefault}>Server default</SelectItem>
                      {options.map((model) => (
                        <SelectItem key={model} value={model} disabled={unavailable && selected === model}>
                          {model}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <p className="text-sm text-muted-foreground">Active model: {settings.model ?? settings.default_model}</p>
                {unavailable && <p className="text-sm text-muted-foreground">The selected Pi model is unavailable.</p>}
                {!settings.models.length && (
                  <p className="text-sm text-muted-foreground">No Pi providers with configured credentials were found.</p>
                )}
                {query && settings.models.length > 0 && matches.length === 0 && (
                  <p className="text-sm text-muted-foreground">No Pi models match your search.</p>
                )}
              </div>
              <Button className="self-start" onClick={() => void save()}
                disabled={saving || unavailable || (settings.model ?? serverDefault) === selected}>
                {saving ? "Saving…" : "Save model"}
              </Button>
            </div>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
          {message && <p role="status" className="mt-3 text-sm text-muted-foreground">{message}</p>}
        </CardContent>
      </Card>
    </div>
  )
}
