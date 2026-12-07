"use client"

import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { ArrowUp, Loader2, Mic, Square } from "lucide-react"

import { Button } from "@/components/ui/button"
import { transcribe } from "@/lib/chat-api"

const MAX_LENGTH = 8000

function subscribeOnline(callback: () => void) {
  window.addEventListener("online", callback)
  window.addEventListener("offline", callback)
  return () => {
    window.removeEventListener("online", callback)
    window.removeEventListener("offline", callback)
  }
}

interface ChatComposerProps {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  onStop: () => void
  streaming: boolean
  /** The assistant cannot take messages (setup state or a reply is still being fetched). */
  disabled: boolean
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
}

export function ChatComposer({ value, onChange, onSend, onStop, streaming, disabled, textareaRef }: ChatComposerProps) {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine !== false, () => true)
  const [recording, setRecording] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [micError, setMicError] = useState<string | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const valueRef = useRef(value)
  valueRef.current = value

  useEffect(() => {
    const element = textareaRef.current
    if (!element) return
    element.style.height = "auto"
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`
  }, [value, textareaRef])

  useEffect(
    () => () => {
      const recorder = recorderRef.current
      if (recorder && recorder.state !== "inactive") recorder.stop()
    },
    [],
  )

  const locked = disabled || !online
  const canSend = !locked && !streaming && value.trim().length > 0

  const toggleRecording = async () => {
    const active = recorderRef.current
    if (active) {
      active.stop()
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setMicError("Voice recording is not supported in this browser.")
      return
    }
    try {
      setMicError(null)
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const chunks: Blob[] = []
      const recorder = new MediaRecorder(stream)
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data)
      }
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop())
        recorderRef.current = null
        setRecording(false)
        setTranscribing(true)
        try {
          const text = (await transcribe(new Blob(chunks, { type: "audio/webm" }))).trim()
          if (text) onChange(valueRef.current ? `${valueRef.current.trimEnd()} ${text}` : text)
          textareaRef.current?.focus()
        } catch (error) {
          setMicError(error instanceof Error ? error.message : "Could not transcribe the recording")
        } finally {
          setTranscribing(false)
        }
      }
      recorder.start()
      recorderRef.current = recorder
      setRecording(true)
    } catch (error) {
      setMicError(error instanceof Error ? error.message : "Microphone access was denied")
    }
  }

  return (
    <div className="space-y-1.5">
      {!online ? <p className="text-xs text-muted-foreground">You are offline. The assistant needs a connection.</p> : null}
      {micError ? (
        <p role="alert" className="text-xs text-destructive">
          {micError}
        </p>
      ) : null}
      <div className="flex items-end gap-2 rounded-xl border bg-background p-2 focus-within:ring-2 focus-within:ring-ring">
        <textarea
          ref={textareaRef}
          value={value}
          rows={1}
          maxLength={MAX_LENGTH}
          disabled={locked}
          aria-label="Message the assistant"
          placeholder="Ask about your tasks"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
            event.preventDefault()
            if (canSend) onSend()
          }}
          className="max-h-[200px] min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-base outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 md:text-sm"
        />
        <Button
          type="button"
          size="icon"
          variant={recording ? "destructive" : "ghost"}
          aria-label={recording ? "Stop recording" : "Dictate a message"}
          disabled={locked || transcribing}
          onClick={() => void toggleRecording()}
        >
          {transcribing ? <Loader2 className="animate-spin" /> : recording ? <Square /> : <Mic />}
        </Button>
        {streaming ? (
          <Button type="button" size="icon" variant="outline" aria-label="Stop" onClick={onStop}>
            <Square />
          </Button>
        ) : (
          <Button type="button" size="icon" aria-label="Send" disabled={!canSend} onClick={onSend}>
            <ArrowUp />
          </Button>
        )}
      </div>
    </div>
  )
}
