"use client"

import { useEffect, useRef } from "react"
import { EditorContent, useEditor, type Editor } from "@tiptap/react"
import { Markdown } from "@tiptap/markdown"
import Link from "@tiptap/extension-link"
import Placeholder from "@tiptap/extension-placeholder"
import StarterKit from "@tiptap/starter-kit"
import Underline from "@tiptap/extension-underline"
import { Bold, Heading2, Italic, List, ListOrdered, Underline as UnderlineIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface TaskNotesEditorProps {
  value: string
  onChange: (value: string) => void
}

function looksLikeHtml(value: string) {
  return /<\/?[a-z][\s\S]*>/i.test(value)
}

function normalizeMarkdownOutput(value: string) {
  return value.replace(/\u00a0/g, " ")
}

const toolbarButtons = [
  {
    key: "bold",
    label: "Bold",
    icon: Bold,
    isActive: (editor: Editor | null) => editor?.isActive("bold") ?? false,
    run: (editor: Editor | null) => editor?.chain().focus().toggleBold().run(),
  },
  {
    key: "italic",
    label: "Italic",
    icon: Italic,
    isActive: (editor: Editor | null) => editor?.isActive("italic") ?? false,
    run: (editor: Editor | null) => editor?.chain().focus().toggleItalic().run(),
  },
  {
    key: "underline",
    label: "Underline",
    icon: UnderlineIcon,
    isActive: (editor: Editor | null) => editor?.isActive("underline") ?? false,
    run: (editor: Editor | null) => editor?.chain().focus().toggleUnderline().run(),
  },
  {
    key: "heading",
    label: "Heading",
    icon: Heading2,
    isActive: (editor: Editor | null) => editor?.isActive("heading", { level: 2 }) ?? false,
    run: (editor: Editor | null) => editor?.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    key: "bulletList",
    label: "Bulleted list",
    icon: List,
    isActive: (editor: Editor | null) => editor?.isActive("bulletList") ?? false,
    run: (editor: Editor | null) => editor?.chain().focus().toggleBulletList().run(),
  },
  {
    key: "orderedList",
    label: "Ordered list",
    icon: ListOrdered,
    isActive: (editor: Editor | null) => editor?.isActive("orderedList") ?? false,
    run: (editor: Editor | null) => editor?.chain().focus().toggleOrderedList().run(),
  },
]

export function TaskNotesEditor({ value, onChange }: TaskNotesEditorProps) {
  const lastSyncedValueRef = useRef(value || "")

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      Markdown,
      Underline,
      Link.configure({
        openOnClick: true,
        autolink: true,
        defaultProtocol: "https",
      }),
      Placeholder.configure({
        placeholder: "Write notes...",
      }),
    ],
    editorProps: {
      attributes: {
        class: "tiptap",
      },
    },
    content: value,
    contentType: looksLikeHtml(value) ? "html" : "markdown",
    onUpdate: ({ editor: currentEditor }) => {
      const nextValue = currentEditor.isEmpty ? "" : normalizeMarkdownOutput(currentEditor.getMarkdown())
      lastSyncedValueRef.current = nextValue
      onChange(nextValue)
    },
  })

  useEffect(() => {
    if (!editor) {
      return
    }

    const nextValue = value || ""
    const isHtml = looksLikeHtml(nextValue)
    if (nextValue === lastSyncedValueRef.current) {
      return
    }

    const currentValue = isHtml ? editor.getHTML() : normalizeMarkdownOutput(editor.getMarkdown())
    if (currentValue !== nextValue) {
      editor.commands.setContent(nextValue || "", {
        emitUpdate: false,
        contentType: isHtml ? "html" : "markdown",
      })
      lastSyncedValueRef.current = nextValue
    }
  }, [editor, value])

  return (
    <div className="overflow-hidden rounded-2xl border bg-background shadow-sm">
      <div className="flex flex-wrap gap-1 border-b bg-muted/30 p-2">
        {toolbarButtons.map((button) => {
          const Icon = button.icon
          const active = button.isActive(editor)

          return (
            <Button
              key={button.key}
              type="button"
              variant="ghost"
              size="icon"
              aria-label={button.label}
              className={cn("h-8 w-8 rounded-lg", active && "bg-accent text-foreground")}
              onClick={() => button.run(editor)}
            >
              <Icon className="h-4 w-4" />
            </Button>
          )
        })}
      </div>
      <div className="task-notes-editor">
        <EditorContent editor={editor} className="task-notes-editor__content" />
      </div>
    </div>
  )
}
