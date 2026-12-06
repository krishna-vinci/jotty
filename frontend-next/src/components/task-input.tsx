"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { HelpCircle, Loader2, Mic, Plus, Square, Wand2 } from "lucide-react"

import { DraftReviewCard } from "@/components/draft-review-card"
import { useUserPreferences } from "@/components/user-preferences-provider"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { parseQuickAdd } from "@/lib/quick-add-parser"
import { fetchApiClient } from "@/lib/api-client"
import type { DraftTask, Label, Project, Task } from "@/lib/types"

interface TaskInputProps {
  onTaskAdd: (task: Task) => void
  projects: Project[]
  defaultProjectId?: number | null
}

interface DraftResponse {
  tasks?: DraftTask[]
  summary?: string | null
}

const LABEL_COLORS = ["#2563eb", "#0891b2", "#16a34a", "#d97706", "#dc2626", "#7c3aed", "#db2777"]

function getRandomLabelColor() {
  return LABEL_COLORS[Math.floor(Math.random() * LABEL_COLORS.length)]
}

export function TaskInput({ onTaskAdd, projects, defaultProjectId = null }: TaskInputProps) {
  const { timezone } = useUserPreferences()
  const [inputValue, setInputValue] = useState("")
  const [aiLoading, setAiLoading] = useState(false)
  const [isRecording, setIsRecording] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draftSummary, setDraftSummary] = useState<string | null>(null)
  const [draftTasks, setDraftTasks] = useState<DraftTask[]>([])
  const [mediaRecorder, setMediaRecorder] = useState<MediaRecorder | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("new") !== "1") return
    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
      const params = new URLSearchParams(window.location.search)
      params.delete("new")
      const query = params.toString()
      window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`)
    }, 100)
    return () => window.clearTimeout(timer)
  }, [])

  const hasDrafts = draftTasks.length > 0
  const projectLookup = useMemo(
    () => new Map(projects.map((project) => [project.name.toLowerCase(), project.id])),
    [projects]
  )

  const resetDrafts = () => {
    setDraftTasks([])
    setDraftSummary(null)
  }

  const ensureLabelsExist = async (labelTitles: string[]) => {
    const uniqueTitles = [...new Set(labelTitles.map((title) => title.trim()).filter(Boolean))]
    if (uniqueTitles.length === 0) {
      return [] as Label[]
    }

    const labelsResponse = await fetchApiClient("/v1/labels")
    if (!labelsResponse.ok) {
      throw new Error(await labelsResponse.text())
    }

    const existingLabels = (await labelsResponse.json()) as Label[]
    const resolvedLabels: Label[] = []

    for (const title of uniqueTitles) {
      const existingLabel = existingLabels.find((label) => label.title.toLowerCase() === title.toLowerCase())
      if (existingLabel) {
        resolvedLabels.push(existingLabel)
        continue
      }

      const createLabelResponse = await fetchApiClient("/v1/labels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, hex_color: getRandomLabelColor() }),
      })

      if (!createLabelResponse.ok) {
        throw new Error(await createLabelResponse.text())
      }

      resolvedLabels.push((await createLabelResponse.json()) as Label)
    }

    return resolvedLabels
  }

  const addLabelsToTask = async (taskId: number, labelTitles: string[]) => {
    const labels = await ensureLabelsExist(labelTitles)
    let latestTask: Task | null = null

    for (const label of labels) {
      const response = await fetchApiClient(`/v1/tasks/${taskId}/labels?label_id=${label.id}`, {
        method: "POST",
      })

      if (!response.ok) {
        throw new Error(await response.text())
      }

      latestTask = (await response.json()) as Task
    }

    return latestTask
  }

  const refreshTask = async (taskId: number) => {
    const response = await fetchApiClient(`/v1/tasks/${taskId}`)
    if (!response.ok) {
      throw new Error(await response.text())
    }

    return (await response.json()) as Task
  }

  const createTask = async (payload: {
    content: string
    projectName?: string | null
    tags?: string[]
    priority?: number | null
    dueDate?: string | Date | null
    reminderTimes?: string[]
    repeatRule?: string | null
  }) => {
    const projectId = payload.projectName ? projectLookup.get(payload.projectName.toLowerCase()) ?? null : defaultProjectId
    const response = await fetchApiClient("/v1/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: payload.content,
        project_id: projectId,
        tags: payload.tags ?? [],
        priority: payload.priority ?? null,
        due_date: payload.dueDate ? new Date(payload.dueDate).toISOString() : null,
        repeat_rule: payload.repeatRule ?? null,
        ...(payload.reminderTimes?.length && { reminders: payload.reminderTimes.map((reminder) => ({ reminder })) }),
      }),
    })

    if (!response.ok) {
      throw new Error(await response.text())
    }

    const task = (await response.json()) as Task

    try {
      const labeledTask = await addLabelsToTask(task.id, payload.tags ?? [])
      return labeledTask ?? task
    } catch (labelError) {
      setError(labelError instanceof Error ? `Task created, but labels could not be attached: ${labelError.message}` : "Task created, but labels could not be attached")
      try {
        return await refreshTask(task.id)
      } catch {
        return task
      }
    }
  }

  const showDrafts = (data: DraftResponse) => {
    if (data.tasks?.length) {
      setDraftTasks(data.tasks)
      setDraftSummary(data.summary ?? null)
      setError(null)
      return
    }

    setError("No tasks were generated from that input.")
  }

  const handleAdd = async () => {
    if (!inputValue.trim()) return

    const parsed = parseQuickAdd(inputValue, timezone)

    try {
      setError(null)
      const task = await createTask({
        content: parsed.title,
        projectName: parsed.project,
        tags: parsed.labels,
        priority: parsed.priority,
        dueDate: parsed.dueDate,
        repeatRule: parsed.recurring,
      })
      onTaskAdd(task)
      setInputValue("")
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Failed to add task")
    }
  }

  const handleAIMagic = async () => {
    const text = inputValue.trim()
    if (!text) return

    setAiLoading(true)
    setError(null)
    try {
      const response = await fetchApiClient("/v1/ingest/text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      })

      if (!response.ok) {
        throw new Error(await response.text())
      }

      showDrafts((await response.json()) as DraftResponse)
    } catch (ingestError) {
      setError(ingestError instanceof Error ? ingestError.message : "AI Magic failed")
    } finally {
      setAiLoading(false)
    }
  }

  const sendVoiceRecording = async (blob: Blob) => {
    setAiLoading(true)
    setError(null)

    try {
      const formData = new FormData()
      formData.append("file", blob, "recording.webm")

      const response = await fetchApiClient("/v1/ingest/voice", {
        method: "POST",
        body: formData,
      })

      if (!response.ok) {
        throw new Error(await response.text())
      }

      showDrafts((await response.json()) as DraftResponse)
    } catch (voiceError) {
      setError(voiceError instanceof Error ? voiceError.message : "Voice capture failed")
    } finally {
      setAiLoading(false)
    }
  }

  const toggleRecording = async () => {
    if (isRecording && mediaRecorder) {
      mediaRecorder.stop()
      setIsRecording(false)
      return
    }

    if (typeof window === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice recording is not supported in this browser.")
      return
    }

    try {
      setError(null)
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const chunks: Blob[] = []
      const recorder = new MediaRecorder(stream)

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunks.push(event.data)
        }
      }

      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop())
        setMediaRecorder(null)
        await sendVoiceRecording(new Blob(chunks, { type: "audio/webm" }))
      }

      recorder.start()
      setMediaRecorder(recorder)
      setIsRecording(true)
    } catch (recordingError) {
      setError(recordingError instanceof Error ? recordingError.message : "Microphone access was denied")
    }
  }

  const handleDraftsConfirmed = async (tasks: DraftTask[]) => {
    setAiLoading(true)
    setError(null)

    try {
      for (const draft of tasks) {
        const task = await createTask({
          content: draft.content,
          projectName: draft.project_name,
          tags: draft.tags,
          priority: draft.priority,
          dueDate: draft.due_at,
          reminderTimes: draft.reminder_times,
          repeatRule: draft.repeat_rule,
        })
        onTaskAdd(task)
      }

      setInputValue("")
      resetDrafts()
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : "Failed to save AI tasks")
    } finally {
      setAiLoading(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="group relative flex-1">
          <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-muted-foreground">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-list-todo"><rect x="3" y="5" width="6" height="6" rx="1" /><path d="m3 17 2 2 4-4" /><path d="M13 6h8" /><path d="M13 12h8" /><path d="M13 18h8" /></svg>
          </div>

          <Input
            ref={inputRef}
            data-task-input="true"
            type="text"
            placeholder="Add a task... (Try: Buy milk +Groceries !1 tomorrow)"
            value={inputValue}
            onChange={(event) => setInputValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                void handleAdd()
              }
            }}
            disabled={hasDrafts}
            className="pl-10 pr-10"
          />

          <button type="button" className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground hover:text-foreground">
            <HelpCircle className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <Button onClick={() => void handleAdd()} disabled={hasDrafts} className="gap-2">
            <Plus className="h-4 w-4" />
            Add
          </Button>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  aria-label="AI Magic"
                  onClick={() => void handleAIMagic()}
                  disabled={aiLoading || !inputValue.trim() || hasDrafts}
                />
              }
            >
              {aiLoading ? <Loader2 className="h-4 w-4 animate-spin text-primary" /> : <Wand2 className="h-4 w-4 text-primary" />}
            </TooltipTrigger>
            <TooltipContent>AI Magic</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon"
                  variant={isRecording ? "destructive" : "outline"}
                  aria-label={isRecording ? "Stop recording" : "Record Brain Dump"}
                  onClick={() => void toggleRecording()}
                  disabled={aiLoading || hasDrafts}
                  className={isRecording ? "animate-pulse" : undefined}
                />
              }
            >
              {aiLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : isRecording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </TooltipTrigger>
            <TooltipContent>{aiLoading ? "Processing..." : isRecording ? "Stop recording" : "Record Brain Dump"}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {error ? <div className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div> : null}

      {hasDrafts ? (
        <DraftReviewCard
          key={draftTasks.map((task) => task.content).join("|")}
          summary={draftSummary}
          tasks={draftTasks}
          onConfirm={(tasks) => void handleDraftsConfirmed(tasks)}
          onCancel={resetDrafts}
          saving={aiLoading}
        />
      ) : null}
    </div>
  )
}
