"""Provision only the guarded disposable acceptance database over browser APIs."""
import json
import os
from pathlib import Path
from urllib.request import Request, urlopen

assert os.environ["DATABASE_URL"].endswith("/jotty_mcp_acceptance")
base = "http://127.0.0.1:8000/v1"


def post(path, data, token=None, method="POST"):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = Request(base + path, json.dumps(data).encode(), headers, method=method)
    with urlopen(req, timeout=10) as response:
        return json.load(response)


session = post("/auth/login", {"username": os.environ["ADMIN_USERNAME"],
                                "password": os.environ["ADMIN_PASSWORD"]})["token"]
post("/auth/register", {"username": "collaborator", "email": "collaborator@example.com",
                        "password": "acceptance-collaborator"})
post("/integrations/settings", {"is_enabled": True, "write_enabled": True}, session, "PATCH")
token = post("/integrations/tokens", {"name": "Disposable acceptance"}, session)["token"]
target = Path("/app/_local/go-mcp-20261107/acceptance.env")
target.touch(mode=0o600, exist_ok=False)
target.write_text("JOTTY_BASE_URL=http://jotty-mcp-acceptance-backend:8000\n"
                  f"JOTTY_API_TOKEN={token}\n"
                  "JOTTY_MCP_TRANSPORT=http\nJOTTY_MCP_HOST=0.0.0.0\n"
                  "JOTTY_MCP_PORT=8923\nJOTTY_MCP_LAYERS=1,2,3\n"
                  "JOTTY_MCP_HTTP_TOKEN=acceptance-transport-secret-000000000000\n")
print("Provisioned isolated acceptance users/token without displaying credentials")
