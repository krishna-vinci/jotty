// Small markdown subset for assistant prose. It produces a plain tree, never HTML.

export type Inline =
  | { type: "text"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; external: boolean; text: string }

export type Block =
  | { type: "paragraph"; children: Inline[] }
  | { type: "list"; ordered: boolean; start: number; items: Inline[][] }

const IN_APP_LINK = /^\/(?:tasks|projects)\/\d+$/
const INLINE_PATTERN = /`([^`\n]+)`|\*\*([^\n]+?)\*\*|\*([^\s*][^\n]*?)\*|\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/

/** Returns how a link may be rendered, or null when it must be shown as plain text. */
export function classifyHref(href: string): { href: string; external: boolean } | null {
  if (IN_APP_LINK.test(href)) return { href, external: false }
  try {
    const url = new URL(href)
    if (url.protocol === "http:" || url.protocol === "https:") return { href: url.href, external: true }
  } catch {
    // relative or malformed targets are not links
  }
  return null
}

export function parseInline(text: string): Inline[] {
  const nodes: Inline[] = []
  let rest = text
  while (rest) {
    const match = INLINE_PATTERN.exec(rest)
    if (!match) {
      nodes.push({ type: "text", text: rest })
      break
    }
    if (match.index > 0) nodes.push({ type: "text", text: rest.slice(0, match.index) })
    const [whole, code, strong, em, label, href] = match
    if (code !== undefined) nodes.push({ type: "code", text: code })
    else if (strong !== undefined) nodes.push({ type: "strong", children: parseInline(strong) })
    else if (em !== undefined) nodes.push({ type: "em", children: parseInline(em) })
    else {
      const target = classifyHref(href)
      nodes.push(target ? { type: "link", ...target, text: label } : { type: "text", text: label })
    }
    rest = rest.slice(match.index + whole.length)
  }
  return nodes
}

const BULLET = /^\s*[-*+]\s+(.*)$/
const NUMBERED = /^\s*(\d+)[.)]\s+(.*)$/
const HEADING = /^#{1,6}\s+(.*)$/

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = []
  let paragraph: string[] = []
  let list: { ordered: boolean; start: number; items: Inline[][] } | null = null

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", children: parseInline(paragraph.join("\n")) })
    paragraph = []
  }
  const flushList = () => {
    if (list) blocks.push({ type: "list", ...list })
    list = null
  }

  for (const line of source.replace(/\r\n?/g, "\n").split("\n")) {
    const bullet = BULLET.exec(line)
    const numbered = bullet ? null : NUMBERED.exec(line)
    const item = bullet?.[1] ?? numbered?.[2]
    if (item !== undefined) {
      flushParagraph()
      const ordered = !!numbered
      if (list && list.ordered !== ordered) flushList()
      // Models often put blank lines or notes between items, so each list keeps its own number.
      list = list ?? { ordered, start: numbered ? Number(numbered[1]) : 1, items: [] }
      list.items.push(parseInline(item))
    } else if (!line.trim()) {
      flushParagraph()
      flushList()
    } else {
      flushList()
      const heading = HEADING.exec(line)
      if (heading) {
        flushParagraph()
        blocks.push({ type: "paragraph", children: [{ type: "strong", children: parseInline(heading[1]) }] })
      } else paragraph.push(line)
    }
  }
  flushParagraph()
  flushList()
  return blocks
}
