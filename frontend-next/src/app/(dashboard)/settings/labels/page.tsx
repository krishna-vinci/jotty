"use client"

import { useEffect, useMemo, useState } from "react"

import { LabelBadge } from "@/components/label-badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { fetchApiClient } from "@/lib/api-client"
import type { Label } from "@/lib/types"

const DEFAULT_COLOR = "#2563eb"

export default function LabelsSettingsPage() {
  const [labels, setLabels] = useState<Label[]>([])
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [hexColor, setHexColor] = useState(DEFAULT_COLOR)
  const [query, setQuery] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const loadLabels = async () => {
      const response = await fetchApiClient("/v1/labels")
      if (!response.ok) {
        setError(await response.text())
        return
      }

      setLabels((await response.json()) as Label[])
    }

    void loadLabels()
  }, [])

  const filteredLabels = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase()
    return [...labels]
      .sort((a, b) => a.title.localeCompare(b.title))
      .filter((label) => !normalizedQuery || label.title.toLowerCase().includes(normalizedQuery) || label.description?.toLowerCase().includes(normalizedQuery))
  }, [labels, query])

  const resetForm = () => {
    setTitle("")
    setDescription("")
    setHexColor(DEFAULT_COLOR)
  }

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError(null)

    try {
      const response = await fetchApiClient("/v1/labels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, description, hex_color: hexColor }),
      })

      if (!response.ok) {
        throw new Error(await response.text())
      }

      const newLabel = (await response.json()) as Label
      setLabels((current) => [...current, newLabel])
      resetForm()
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Failed to create label")
    } finally {
      setSaving(false)
    }
  }

  const handleUpdate = async (labelId: number, payload: Partial<Label>) => {
    setError(null)
    try {
      const response = await fetchApiClient(`/v1/labels/${labelId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        throw new Error(await response.text())
      }

      const updatedLabel = (await response.json()) as Label
      setLabels((current) => current.map((label) => (label.id === labelId ? updatedLabel : label)))
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "Failed to update label")
    }
  }

  const handleDelete = async (labelId: number) => {
    setError(null)
    try {
      const response = await fetchApiClient(`/v1/labels/${labelId}`, { method: "DELETE" })
      if (!response.ok) {
        throw new Error(await response.text())
      }
      setLabels((current) => current.filter((label) => label.id !== labelId))
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Failed to delete label")
    }
  }

  return (
    <div className="max-w-4xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Labels</h1>
        <p className="mt-1 text-sm text-muted-foreground">Reusable, color-coded labels inspired by Vikunja. Create them once, then attach them to tasks from the task modal.</p>
      </div>

      <section className="rounded-xl border border-border p-6">
        <form onSubmit={(event) => void handleCreate(event)} className="space-y-4">
          <div>
            <h2 className="text-base font-semibold">Create label</h2>
            <p className="text-sm text-muted-foreground">Use short names so they stay readable inside task rows and cards.</p>
          </div>

          <div className="grid gap-4 md:grid-cols-[1.4fr_1fr_auto]">
            <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Label title" required />
            <Input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Description (optional)" />
            <div className="flex items-center gap-3 rounded-md border px-3">
              <label htmlFor="label-color" className="text-sm font-medium">Color</label>
              <input id="label-color" type="color" value={hexColor} onChange={(event) => setHexColor(event.target.value)} className="h-10 w-12 bg-transparent" />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-sm text-muted-foreground">
              <span>Preview</span>
              <LabelBadge label={{ id: 0, title: title || "Example", description: description || null, hex_color: hexColor, owner_id: 0, created_at: "", updated_at: "" }} />
            </div>
            <Button type="submit" disabled={saving || !title.trim()}>{saving ? "Creating..." : "Create label"}</Button>
          </div>
        </form>
      </section>

      <section className="space-y-4 rounded-xl border border-border p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold">Existing labels</h2>
            <p className="text-sm text-muted-foreground">Search, rename, recolor, or delete labels.</p>
          </div>
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search labels" className="max-w-xs" />
        </div>

        <div className="space-y-3">
          {filteredLabels.map((label) => (
            <div key={label.id} className="grid gap-3 rounded-lg border p-4 md:grid-cols-[1.2fr_1fr_auto_auto] md:items-center">
              <Input defaultValue={label.title} onBlur={(event) => void handleUpdate(label.id, { title: event.target.value })} />
              <Input defaultValue={label.description ?? ""} onBlur={(event) => void handleUpdate(label.id, { description: event.target.value || null })} />
              <div className="flex items-center gap-3 rounded-md border px-3">
                <input type="color" defaultValue={label.hex_color ?? DEFAULT_COLOR} onChange={(event) => void handleUpdate(label.id, { hex_color: event.target.value })} className="h-10 w-12 bg-transparent" />
                <LabelBadge label={{ ...label, hex_color: label.hex_color ?? DEFAULT_COLOR }} />
              </div>
              <Button variant="outline" onClick={() => void handleDelete(label.id)}>Delete</Button>
            </div>
          ))}

          {filteredLabels.length === 0 ? <div className="rounded-lg border border-dashed py-10 text-center text-sm text-muted-foreground">No labels yet.</div> : null}
        </div>
      </section>

      {error ? <div className="rounded-md border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div> : null}
    </div>
  )
}
