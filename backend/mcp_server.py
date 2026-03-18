from fastapi import FastAPI
from mcp.server.fastapi import FastAPIServer
import os
import git
from datetime import datetime

app = FastAPI()
mcp = FastAPIServer(app)

# Assuming Markdown files are stored in a dedicated docs/ directory in the repo
DOCS_DIR = "/home/krishna/jotty/docs"
repo = git.Repo("/home/krishna/jotty")

@mcp.tool("save_document")
async def save_document(title: str, content: str, tags: list[str], category: str):
    """Saves a structured document to the KB."""
    filename = f"{title.lower().replace(' ', '_')}.md"
    filepath = os.path.join(DOCS_DIR, filename)
    
    frontmatter = f"""---
title: "{title}"
tags: {tags}
category: "{category}"
created: "{datetime.now().strftime('%Y-%m-%d')}"
status: "draft"
---
{content}
"""
    with open(filepath, "w") as f:
        f.write(frontmatter)
    
    repo.index.add([filepath])
    repo.index.commit(f"Add document: {title}")
    return {"status": "success", "file": filename}

@mcp.tool("query_knowledge")
async def query_knowledge(search_term: str):
    """Searches the knowledge base using FTS."""
    # Placeholder: In a real implementation, this would use SQLite FTS5 or Postgres tsvector
    # For now, a simple grep simulation
    results = []
    for root, dirs, files in os.walk(DOCS_DIR):
        for file in files:
            if file.endswith(".md"):
                filepath = os.path.join(root, file)
                with open(filepath, "r") as f:
                    content = f.read()
                    if search_term in content:
                        results.append(file)
    return {"results": results}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
