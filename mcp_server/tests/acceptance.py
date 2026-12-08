"""Exercise every Go MCP tool through HTTP against a disposable Jotty stack.

Run inside the acceptance backend container after migrations and token setup.
Only the database named jotty_mcp_acceptance is allowed. No external AI calls.
"""
import base64
import json
import os
from urllib.error import HTTPError
from urllib.request import Request, urlopen

assert os.environ["DATABASE_URL"].endswith("/jotty_mcp_acceptance"), "isolated DB required"
BASE = "http://127.0.0.1:8000"
MCP = "http://jotty-mcp-acceptance:8923/mcp"
SECRET = "acceptance-transport-secret-000000000000"
called = set()


def request(url, data=None, token=None, method=None):
    headers = {"Accept": "application/json, text/event-stream"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = Request(url, data=json.dumps(data).encode() if data is not None else None,
                  headers=headers, method=method)
    with urlopen(req, timeout=30) as response:
        raw = response.read().decode()
    if raw.startswith("event:") or raw.startswith("data:"):
        raw = [line[6:] for line in raw.splitlines() if line.startswith("data: ")][-1]
    return json.loads(raw) if raw else None


def rpc(method, params=None):
    result = request(MCP, {"jsonrpc": "2.0", "id": 1, "method": method,
                           "params": params or {}}, SECRET)
    assert "error" not in result, result.get("error")
    return result["result"]


def call(tool_name, **args):
    result = rpc("tools/call", {"name": tool_name, "arguments": args})
    assert not result.get("isError"), (tool_name, result)
    called.add(tool_name)
    return json.loads(result["content"][0]["text"])


rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                   "clientInfo": {"name": "acceptance", "version": "1"}})
available = {tool["name"] for tool in rpc("tools/list")["tools"]}
assert len(available) == 43, len(available)
assert call("jotty_status")["write_enabled"] is True

users = call("list_users")
other = next(user["id"] for user in users if user["username"] == "collaborator")
project = call("create_project", name="Acceptance project", description="Temporary test")
project_id = project["id"]
assert call("get_project", project_id=project_id)["name"] == "Acceptance project"
call("update_project", project_id=project_id, is_favorite=False, description=None)
assert any(p["id"] == project_id for p in call("list_projects"))

task = call("create_task", content="Acceptance task", project_id=project_id,
            due_date="2026-12-01T09:00:00+05:30", repeat_rule="every 2 days")
task_id = task["id"]
call("update_task", task_id=task_id, description=None, is_favorite=False, priority=0)
assert call("get_task", task_id=task_id)["priority"] == 0
assert call("list_tasks", project_id=project_id, text="acceptance", status="pending")["total"] == 1
call("complete_task", task_id=task_id)

label = call("create_label", title="Acceptance", hex_color="#123456")
call("update_label", label_id=label["id"], description=None, hex_color=None)
assert any(l["id"] == label["id"] for l in call("list_labels"))
call("add_task_label", task_id=task_id, label_id=label["id"])
call("remove_task_label", task_id=task_id, label_id=label["id"])

reminder = call("create_reminder", task_id=task_id, reminder="2026-12-02T09:00:00+05:30")
call("update_reminder", reminder_id=reminder["id"], reminder="2026-12-02T10:00:00Z")
assert len(call("list_reminders", task_id=task_id)) == 1
call("subscribe_task", task_id=task_id)
call("unsubscribe_task", task_id=task_id)

team = call("create_team", name="Acceptance team")
member = call("add_team_member", team_id=team["id"], user_id=other)
assert len(call("list_team_members", team_id=team["id"])) == 1
call("update_team_member", team_id=team["id"], member_id=member["id"], is_team_admin=False)
assert any(t["id"] == team["id"] for t in call("list_teams"))
call("share_project_user", project_id=project_id, user_id=other, permission="read")
call("share_project_team", project_id=project_id, team_id=team["id"], permission="write")
assert call("get_project_shares", project_id=project_id)["users"]
call("add_task_assignee", task_id=task_id, user_id=other)
call("remove_task_assignee", task_id=task_id, user_id=other)
call("remove_team_member", team_id=team["id"], member_id=member["id"])

assert call("parse_task_text", text="Tomorrow plan a review")["tasks"] == []
assert call("parse_task_voice", audio_base64=base64.b64encode(b"fixture").decode(),
            filename="note.wav", mime_type="audio/wav")["tasks"] == []
preferences = call("get_notification_preferences")
assert len(preferences["digest_time"]) == 5
assert call("update_notification_preferences", notifications_enabled=False)["notifications_enabled"] is False

assert call("export_data")["projects"]
snapshot = call("create_backup")
assert call("list_backups")
assert call("get_backup", snapshot_id=snapshot["id"])

call("delete_reminder", reminder_id=reminder["id"])
call("delete_label", label_id=label["id"])
call("delete_task", task_id=task_id)
assert call("list_tasks", project_id=project_id)["total"] == 0
assert called == available, f"Untested tools: {available - called}"
print(f"PASS: all {len(called)} Go MCP tools against isolated Jotty API/PostgreSQL; AI calls stubbed")
