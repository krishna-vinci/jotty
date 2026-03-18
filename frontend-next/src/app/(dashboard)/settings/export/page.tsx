"use client"

import { useEffect, useState } from "react"
import { Clock, Download, Plus, RefreshCw } from "lucide-react"

import { Button } from "@/components/ui/button"
import { fetchApiClient } from "@/lib/api-client"
import type { BackupSnapshot } from "@/lib/types"

export default function ExportPage() {
  const [snapshots, setSnapshots] = useState<BackupSnapshot[]>([])
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [msg, setMsg] = useState("")
  const [error, setError] = useState("")

  const loadSnapshots = async () => {
    setLoading(true)
    try {
      const response = await fetchApiClient("/v1/export/backups")
      if (response.ok) {
        setSnapshots((await response.json()) as BackupSnapshot[])
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadSnapshots()
  }, [])

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = filename
    link.click()
    URL.revokeObjectURL(url)
  }

  const exportAll = async () => {
    setDownloading(true)
    setError("")

    try {
      const response = await fetchApiClient("/v1/export/json")
      if (!response.ok) {
        throw new Error(await response.text())
      }

      const blob = await response.blob()
      downloadBlob(blob, `jotty-export-${new Date().toISOString().split("T")[0]}.json`)
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : "Export failed")
    } finally {
      setDownloading(false)
    }
  }

  const createSnapshot = async () => {
    setCreating(true)
    setError("")
    setMsg("")

    try {
      const response = await fetchApiClient("/v1/export/backups", { method: "POST" })
      if (!response.ok) {
        throw new Error(await response.text())
      }

      setMsg("Snapshot created.")
      await loadSnapshots()
    } catch (snapshotError) {
      setError(snapshotError instanceof Error ? snapshotError.message : "Backup failed")
    } finally {
      setCreating(false)
    }
  }

  const downloadSnapshot = async (snapshot: BackupSnapshot) => {
    const response = await fetchApiClient(`/v1/export/backups/${snapshot.id}`)
    if (!response.ok) {
      setError(await response.text())
      return
    }

    const blob = await response.blob()
    downloadBlob(blob, `jotty-backup-${snapshot.created_at.split("T")[0]}.json`)
  }

  return (
    <div className="max-w-2xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Export & Backups</h1>
        <p className="mt-1 text-sm text-muted-foreground">Download your data or manage weekly snapshots.</p>
      </div>

      {msg ? <div className="rounded-md border border-emerald-500/20 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-700">{msg}</div> : null}
      {error ? <div className="rounded-md border border-destructive/20 bg-destructive/10 px-4 py-2 text-sm text-destructive">{error}</div> : null}

      <section className="space-y-4 rounded-xl border border-border p-6">
        <div>
          <h2 className="text-base font-semibold">Export Data</h2>
          <p className="text-sm text-muted-foreground">Download all your projects and tasks as a single JSON file.</p>
        </div>
        <Button className="gap-2" onClick={() => void exportAll()} disabled={downloading}>
          <Download className="h-4 w-4" />
          {downloading ? "Preparing download..." : "Download JSON Export"}
        </Button>
      </section>

      <section className="space-y-4 rounded-xl border border-border p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold">Backup Snapshots</h2>
            <p className="text-sm text-muted-foreground">Up to 7 snapshots are kept automatically.</p>
          </div>
          <Button variant="outline" className="gap-2" onClick={() => void createSnapshot()} disabled={creating}>
            <Plus className="h-4 w-4" />
            {creating ? "Creating..." : "Create Now"}
          </Button>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <RefreshCw className="h-4 w-4 animate-spin" />
            Loading snapshots...
          </div>
        ) : snapshots.length === 0 ? (
          <div className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
            No snapshots yet. Create your first backup when you are ready.
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {snapshots.map((snapshot) => (
              <li key={snapshot.id} className="flex items-center justify-between gap-4 py-3">
                <div className="flex items-center gap-2 text-sm">
                  <Clock className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                  <span>{new Date(snapshot.created_at).toLocaleString()}</span>
                </div>
                <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void downloadSnapshot(snapshot)}>
                  <Download className="h-3.5 w-3.5" />
                  Download
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
