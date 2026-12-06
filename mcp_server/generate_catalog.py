"""Run in the backend Docker image from the repository root.

Generate explicit MCP schemas and route mappings from the application's OpenAPI.
This is a build-time catalogue; no arbitrary routes are exposed at runtime.
"""
import copy
import json
from pathlib import Path

from backend.main import app


# Method, API path, tool name, layer, description.
OPERATIONS = [
    ("GET", "/tasks", "list_tasks", 1, "List visible tasks. Project/favorite filters run on the server; text/status/offset/limit filters run in this adapter."),
    ("GET", "/tasks/{task_id}", "get_task", 1, "Read a task, including labels, assignees, reminders, and subscription state."),
    ("POST", "/tasks", "create_task", 2, "Create a task. Without project_id it goes to your Inbox. Use timezone-aware ISO dates and repeat_rule for recurrence."),
    ("PATCH", "/tasks/{task_id}", "update_task", 2, "Edit only supplied task fields. Explicit null clears nullable fields; omitted fields stay unchanged. Status: draft, pending, completed."),
    ("DELETE", "/tasks/{task_id}", "delete_task", 3, "Permanently delete a task and its associated records."),
    ("GET", "/projects", "list_projects", 1, "List owned and shared projects visible to your account."),
    ("GET", "/projects/{project_id}", "get_project", 1, "Read a project."),
    ("POST", "/projects", "create_project", 2, "Create a project."),
    ("PATCH", "/projects/{project_id}", "update_project", 2, "Edit supplied project fields, including favorites and prompt."),
    ("GET", "/labels", "list_labels", 1, "List your personal labels."),
    ("POST", "/labels", "create_label", 2, "Create a personal label."),
    ("PATCH", "/labels/{label_id}", "update_label", 2, "Edit a personal label."),
    ("DELETE", "/labels/{label_id}", "delete_label", 3, "Permanently delete a personal label and its task associations."),
    ("POST", "/tasks/{task_id}/labels", "add_task_label", 2, "Attach one of your labels to an editable task."),
    ("DELETE", "/tasks/{task_id}/labels/{label_id}", "remove_task_label", 2, "Detach a personal label from an editable task."),
    ("POST", "/tasks/{task_id}/assignees", "add_task_assignee", 3, "Assign a user who can access this task. Requires task edit access."),
    ("DELETE", "/tasks/{task_id}/assignees/{user_id}", "remove_task_assignee", 3, "Remove a task assignee. Requires task edit access."),
    ("GET", "/tasks/{task_id}/reminders", "list_reminders", 1, "List a task's reminders."),
    ("POST", "/tasks/{task_id}/reminders", "create_reminder", 2, "Create a task reminder. Supply reminder as a UTC ISO date, e.g. 2026-12-01T09:00:00Z."),
    ("PUT", "/reminders/{reminder_id}", "update_reminder", 2, "Update supplied reminder fields."),
    ("DELETE", "/reminders/{reminder_id}", "delete_reminder", 3, "Delete a task reminder."),
    ("POST", "/tasks/{task_id}/subscription", "subscribe_task", 2, "Subscribe your account to task notifications."),
    ("DELETE", "/tasks/{task_id}/subscription", "unsubscribe_task", 2, "Unsubscribe your account from task notifications."),
    ("GET", "/teams", "list_teams", 1, "List teams you own or belong to."),
    ("GET", "/teams/{team_id}/members", "list_team_members", 1, "List members of a visible team, including membership IDs."),
    ("POST", "/teams", "create_team", 2, "Create a team owned by your account."),
    ("POST", "/teams/{team_id}/members", "add_team_member", 3, "Add a team member. Team owner or administrator only."),
    ("PATCH", "/teams/{team_id}/members/{member_id}", "update_team_member", 3, "Change team administrator status. member_id is the membership ID, not a user ID."),
    ("DELETE", "/teams/{team_id}/members/{member_id}", "remove_team_member", 3, "Remove a team member and their team-derived project access."),
    ("GET", "/projects/{project_id}/shares", "get_project_shares", 1, "Inspect project shares. Requires project administrator access."),
    ("POST", "/projects/{project_id}/shares/users", "share_project_user", 3, "Grant or change user project access: read, write, or admin. Requires project admin access."),
    ("POST", "/projects/{project_id}/shares/teams", "share_project_team", 3, "Grant or change team project access: read, write, or admin. Requires project admin access."),
    ("GET", "/users", "list_users", 1, "Look up user IDs for collaboration."),
    ("POST", "/ingest/text", "parse_task_text", 2, "Use configured AI to parse text into task drafts. Does not save tasks. May incur AI usage."),
    ("GET", "/export/json", "export_data", 1, "Export owned projects and tasks as JSON. This is not a complete backup of all application tables."),
    ("GET", "/export/backups", "list_backups", 1, "List your stored project/task snapshots."),
    ("GET", "/export/backups/{snapshot_id}", "get_backup", 1, "Read one of your stored project/task snapshots."),
    ("POST", "/export/backups", "create_backup", 3, "Create a project/task snapshot. Keeps seven snapshots and permanently prunes older snapshots."),
    ("GET", "/notifications/telegram", "get_notification_preferences", 1, "Read your Telegram notification preferences and link status. Does not reveal webhook secrets."),
    ("PATCH", "/notifications/telegram", "update_notification_preferences", 2, "Update supplied Telegram preferences; unspecified preferences are preserved. Does not send a test message."),
]


def clean(value):
    if isinstance(value, list):
        return [clean(v) for v in value]
    if not isinstance(value, dict):
        return value
    # Defaults must never materialize omitted PATCH fields.
    return {k: clean(v) for k, v in value.items() if k != "default"}


def generate():
    spec = app.openapi()
    definitions = clean(spec["components"]["schemas"])
    result = []
    for method, path, name, layer, description in OPERATIONS:
        operation = spec["paths"]["/v1" + path][method.lower()]
        properties, required, parameters, body_fields = {}, [], [], []
        for parameter in operation.get("parameters", []):
            key = parameter["name"]
            properties[key] = clean(parameter["schema"])
            if key.endswith("_id"):
                properties[key]["minimum"] = 1
                properties[key]["maximum"] = 9007199254740991
            if parameter.get("required"):
                required.append(key)
            parameters.append({"name": key, "in": parameter["in"]})
        body = operation.get("requestBody", {}).get("content", {}).get("application/json", {}).get("schema")
        if body:
            if "$ref" in body:
                body = definitions[body["$ref"].rsplit("/", 1)[1]]
            properties.update(copy.deepcopy(body["properties"]))
            body_fields = list(body["properties"])
            required.extend(body.get("required", []))
        for key in ("content", "name", "title", "text"):
            if key in properties:
                properties[key].setdefault("minLength", 1)
        if name == "list_tasks":
            properties.update({"text": {"type": "string", "description": "Case-insensitive substring in content/description."}, "status": {"type": "string", "enum": ["draft", "pending", "completed"]}, "offset": {"type": "integer", "minimum": 0}, "limit": {"type": "integer", "minimum": 1, "maximum": 100}})
        if name == "update_notification_preferences":
            required = []
        nonnullable = {
            "update_task": ("content", "status", "tags", "is_favorite", "repeat_mode"),
            "update_project": ("name", "is_favorite", "is_persistent"),
            "update_label": ("title",),
            "update_reminder": ("reminder",),
        }
        for key in nonnullable.get(name, ()):
            field = properties[key]
            if "anyOf" in field:
                variants = [v for v in field["anyOf"] if v.get("type") != "null"]
                field["anyOf"] = variants
        schema = {"type": "object", "properties": properties, "additionalProperties": False}
        if required:
            schema["required"] = required
        needed = {}

        def refs(value):
            if isinstance(value, dict):
                if "$ref" in value:
                    ref = value["$ref"].rsplit("/", 1)[1]
                    value["$ref"] = "#/$defs/" + ref
                    if ref not in needed:
                        needed[ref] = copy.deepcopy(definitions[ref])
                        refs(needed[ref])
                for child in list(value.values()):
                    refs(child)
            elif isinstance(value, list):
                for child in value:
                    refs(child)

        refs(schema)
        if needed:
            schema["$defs"] = needed
        result.append({"name": name, "method": method, "path": path, "layer": layer, "description": description, "parameters": parameters, "body_fields": body_fields, "schema": schema})
    target = Path("mcp_server/internal/tools/catalog.json")
    target.write_text(json.dumps(result, indent=2) + "\n")
    print(f"Generated {len(result)} operations into {target}")


if __name__ == "__main__":
    generate()
