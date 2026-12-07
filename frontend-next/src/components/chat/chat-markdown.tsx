import Link from "next/link"

import { parseMarkdown, type Inline } from "@/lib/chat-markdown"

function renderInline(nodes: Inline[]): React.ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text":
        return node.text
      case "strong":
        return <strong key={index}>{renderInline(node.children)}</strong>
      case "em":
        return <em key={index}>{renderInline(node.children)}</em>
      case "code":
        return (
          <code key={index} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
            {node.text}
          </code>
        )
      case "link": {
        const className = "font-medium text-primary underline underline-offset-2 break-words"
        return node.external ? (
          <a key={index} href={node.href} target="_blank" rel="noopener noreferrer" className={className}>
            {node.text}
          </a>
        ) : (
          <Link key={index} href={node.href} className={className}>
            {node.text}
          </Link>
        )
      }
    }
  })
}

export function ChatMarkdown({ text }: { text: string }) {
  return (
    <div className="space-y-2 break-words text-sm leading-6">
      {parseMarkdown(text).map((block, index) =>
        block.type === "paragraph" ? (
          <p key={index} className="whitespace-pre-wrap">
            {renderInline(block.children)}
          </p>
        ) : block.ordered ? (
          <ol key={index} start={block.start} className="list-decimal space-y-1 pl-5">
            {block.items.map((item, position) => (
              <li key={position}>{renderInline(item)}</li>
            ))}
          </ol>
        ) : (
          <ul key={index} className="list-disc space-y-1 pl-5">
            {block.items.map((item, position) => (
              <li key={position}>{renderInline(item)}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  )
}
