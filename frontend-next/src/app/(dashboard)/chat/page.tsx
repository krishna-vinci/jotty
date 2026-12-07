import { ChatClient } from "@/components/chat/chat-client"

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const { project } = await searchParams
  const projectId = project && /^\d+$/.test(project) ? Number(project) : null
  return <ChatClient key={projectId ?? "latest"} initialProjectId={projectId} />
}
