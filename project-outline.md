# Project Plan: AetherList (Frictionless AI Task Orchestrator)

## 1. Introduction
AetherList is a minimal, high-intelligence task management system designed to eliminate the friction between thought and capture. Unlike traditional todo apps that require manual sorting and menu navigation, AetherList leverages Natural Language Processing (NLP) and voice-to-text to handle organization. It is built for power users and self-hosters who want a "local-first" assistant that can brainstorm complex projects via a chat interface while maintaining a simple, lightning-fast inbox for daily tasks.

## 2. Core Philosophy
* **Frictionless Entry:** Text or voice capture must be instantaneous.
* **Intentionality:** AI suggests and drafts; the user confirms and commits.
* **Contextual Intelligence:** Projects have "memory" and custom personas (2nd-layer prompts).
* **Extensible:** Standardized API and MCP (Model Context Protocol) support for integration into external codebases and IDEs.

---

## 3. Feature Overview

### Capture & Organization
* **Smart Parsing:** Support for inline `@project` and `#tag` identifiers.
* **Auto-Categorization:** AI automatically assigns projects/tags if omitted based on task content and historical data.
* **Whisper Brain Dump:** Optional "eyes-free" voice capture. Users can record long rambles; the AI extracts actionable tasks and discards the fluff.
* **PWA Support:** Mobile-friendly web interface that can be "Installed" for an app-like experience.

### AI & Brainstorming
* **AI Mode (The Chat Hub):** A dedicated route to brainstorm project steps. The AI drafts tasks in a "Pending" state for user approval.
* **Project Persistence:** Users can "Pin/Persist" a project to load its full history into the LLM's active context window.
* **2nd-Layer Prompts:** Every project supports a hidden custom system prompt to tune the AI’s behavior (e.g., "Focus on technical hardware specs for the @homelab project").
* **DB Indexing:** Lightweight background indexing (SQLite FTS5) to provide the AI with relevant task context without manual data entry.

### Notifications & Connectivity
* **Dual-Channel Alerts:** Browser **Web Push** for task reminders, with **Telegram** as an optional notification channel.
* **MCP Server:** Provides a standardized interface for external agents (like Cursor or VS Code) to read/write tasks.
* **Pluggable SDK:** Compatible with OpenAI-style endpoints (OpenAI, Anthropic, or local models via LM Studio/llama.cpp).

---

## 4. Technical Architecture

### UI Routes
1.  **Overview (Inbox):** The landing page. Rapid text/voice input bar + Today's focus.
2.  **Projects:** Grouped view of tasks. Management of 2nd-layer prompts and persistence toggles.
3.  **AI Mode:** Full-screen chat interface for deep-dive planning.
4.  **Settings:** API keys, Base URLs, Telegram credentials and Web Push configuration, and MCP configurations.

### FastAPI Endpoints

#### Ingestion & AI
* `POST /v1/ingest/text`: Parses raw input. Routes to Direct Commit or AI Draft.
* `POST /v1/ingest/voice`: Transcribes audio via Whisper and processes the text.
* `POST /v1/chat/brainstorm`: The backend logic for AI Mode conversational planning.
* `POST /v1/chat/confirm`: Explicitly moves "Draft" tasks to the active database.

#### Management (CRUD)
* `GET /v1/tasks`: Retrieve tasks with filters (project, tag, status).
* `POST /v1/tasks`: Direct task creation (bypasses AI).
* `PATCH /v1/tasks/{id}`: Update status, project, or content.
* `DELETE /v1/tasks/{id}`: Remove task.

#### Project Metadata
* `GET /v1/projects`: List all active projects.
* `PUT /v1/projects/{name}/prompt`: Update the 2nd-layer persona for a project.

#### Webhooks & MCP
* `POST /v1/webhooks/telegram`: Handles incoming Telegram bot messages.
* `GET /mcp/sse`: SSE endpoint for MCP clients.
* `POST /mcp/messages`: Handles MCP tool calls (list_tasks, create_task, etc.).

---

## 5. User Workflow Examples

### The "Brain Dump" (Eyes-Free)
1. User taps the Mic icon in the **Overview**.
2. User says: *"I need to order a new relay for the garden irrigation system @garden, also don't forget to check the backup logs on Proxmox tonight."*
3. Whisper transcribes -> LLM identifies two tasks -> One is routed to `@garden`, one to `@homelab`.
4. User receives a Telegram confirmation: *"2 tasks added. Check them out in Overview."*

### The "Deep Plan" (AI Mode)
1. User opens **AI Mode** and selects `@garden`.
2. The UI loads the custom 2nd-layer prompt: *"The user lives in Telangana, India; focus on heat-resistant plants and drip irrigation."*
3. User asks: *"Help me plan the irrigation timing."*
4. AI proposes 5 steps based on the project's persistent context and the custom prompt.
5. User clicks **"Commit All"**; tasks are added to the database.

---
**Next Step for Agent:** Please draft the Pydantic models for `Task`, `Project`, and `DraftResponse` to establish the data contract between the frontend and the FastAPI backend.