package tools

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"mime"
	"mime/multipart"
	"net/textproto"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/krishna/jotty-mcp/internal/jotty"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

//go:embed catalog.json
var catalogue []byte

type Parameter struct {
	Name string `json:"name"`
	In   string `json:"in"`
}
type Operation struct {
	Name        string         `json:"name"`
	Method      string         `json:"method"`
	Path        string         `json:"path"`
	Layer       int            `json:"layer"`
	Description string         `json:"description"`
	Parameters  []Parameter    `json:"parameters"`
	BodyFields  []string       `json:"body_fields"`
	Schema      map[string]any `json:"schema"`
}

func Operations() []Operation {
	var ops []Operation
	if err := json.Unmarshal(catalogue, &ops); err != nil {
		panic("invalid embedded operation catalogue")
	}
	return ops
}

func Register(s *mcp.Server, c *jotty.Client, layers map[int]bool) {
	for _, op := range Operations() {
		if !layers[op.Layer] {
			continue
		}
		register(s, op.Name, op.Description, op.Schema, op.Method == "GET", destructive(op), func(ctx context.Context, args map[string]any) (any, error) { return call(ctx, c, op, args) })
	}
	if layers[1] {
		register(s, "jotty_status", "Verify personal API token, account access, and external API write setting.", object(nil), true, false, func(ctx context.Context, _ map[string]any) (any, error) {
			return c.Do(ctx, "GET", "/status", nil, nil, "")
		})
	}
	if layers[2] {
		register(s, "complete_task", "Mark a task completed. Uses Jotty's task update behavior.", object(map[string]any{"task_id": map[string]any{"type": "integer", "minimum": 1}}, "task_id"), false, true, func(ctx context.Context, a map[string]any) (any, error) {
			return c.Do(ctx, "PATCH", fmt.Sprintf("/tasks/%.0f", a["task_id"].(float64)), nil, []byte(`{"status":"completed"}`), "application/json")
		})
		register(s, "parse_task_voice", "Parse base64 audio into task drafts using configured transcription and AI. Does not save tasks; may incur AI usage. Maximum decoded audio: 5 MiB.", object(map[string]any{"audio_base64": map[string]any{"type": "string", "minLength": 1, "maxLength": 6990508}, "filename": map[string]any{"type": "string", "minLength": 1, "maxLength": 120}, "mime_type": map[string]any{"type": "string", "enum": []string{"audio/wav", "audio/mpeg", "audio/mp4", "audio/webm", "audio/ogg", "audio/flac"}}}, "audio_base64", "filename", "mime_type"), false, false, func(ctx context.Context, a map[string]any) (any, error) { return voice(ctx, c, a) })
	}
}

func destructive(op Operation) bool {
	return op.Method == "DELETE" || op.Method == "PATCH" || op.Method == "PUT" || op.Name == "create_backup" || strings.HasPrefix(op.Name, "share_project") || op.Name == "add_team_member" || op.Name == "add_task_assignee"
}

type handler func(context.Context, map[string]any) (any, error)

func register(s *mcp.Server, name, description string, schema map[string]any, read, destructive bool, h handler) {
	open := name == "parse_task_text" || name == "parse_task_voice"
	mcp.AddTool(s, &mcp.Tool{Name: name, Description: description, InputSchema: schema, Annotations: &mcp.ToolAnnotations{ReadOnlyHint: read, DestructiveHint: &destructive, OpenWorldHint: &open, IdempotentHint: read}}, func(ctx context.Context, _ *mcp.CallToolRequest, args map[string]any) (*mcp.CallToolResult, any, error) {
		result, err := h(ctx, args)
		if err != nil {
			return nil, nil, err
		}
		raw, err := json.Marshal(result)
		if err != nil {
			return nil, nil, fmt.Errorf("could not encode tool result")
		}
		if len(raw) > jotty.MaxResponseBytes {
			return nil, nil, fmt.Errorf("tool result exceeds 8 MiB; narrow the request")
		}
		return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: string(raw)}}}, nil, nil
	})
}

func object(props map[string]any, required ...string) map[string]any {
	if props == nil {
		props = map[string]any{}
	}
	s := map[string]any{"type": "object", "properties": props, "additionalProperties": false}
	if len(required) > 0 {
		s["required"] = required
	}
	return s
}

func call(ctx context.Context, c *jotty.Client, op Operation, args map[string]any) (any, error) {
	path := op.Path
	query := url.Values{}
	for _, p := range op.Parameters {
		v, ok := args[p.Name]
		if !ok || v == nil {
			continue
		}
		value := fmt.Sprint(v)
		if n, ok := v.(float64); ok {
			value = strconv.FormatFloat(n, 'f', -1, 64)
		}
		if p.In == "path" {
			path = strings.ReplaceAll(path, "{"+p.Name+"}", url.PathEscape(value))
		} else if p.In == "query" {
			query.Set(p.Name, value)
		}
	}
	if strings.Contains(path, "{") {
		return nil, fmt.Errorf("missing resource ID")
	}
	body := map[string]any{}
	for _, field := range op.BodyFields {
		if v, ok := args[field]; ok {
			body[field] = v
		}
	}
	if err := validateFields(body); err != nil {
		return nil, err
	}
	if op.Name == "update_notification_preferences" {
		current, err := c.Do(ctx, "GET", op.Path, nil, nil, "")
		if err != nil {
			return nil, err
		}
		values, ok := current.(map[string]any)
		if !ok {
			return nil, fmt.Errorf("invalid preference response")
		}
		for _, key := range op.BodyFields {
			if _, supplied := body[key]; !supplied {
				if value, exists := values[key]; exists {
					body[key] = value
				}
			}
		}
	}
	var raw []byte
	ct := ""
	if len(op.BodyFields) > 0 {
		var err error
		raw, err = json.Marshal(body)
		if err != nil {
			return nil, fmt.Errorf("invalid request fields")
		}
		ct = "application/json"
	}
	result, err := c.Do(ctx, op.Method, path, query, raw, ct)
	if err != nil {
		return nil, err
	}
	if op.Name == "list_tasks" {
		return paginateTasks(result, args)
	}
	if op.Name == "get_notification_preferences" || op.Name == "update_notification_preferences" {
		if values, ok := result.(map[string]any); ok {
			delete(values, "webhook_url")
		}
	}
	return result, nil
}

func validateFields(body map[string]any) error {
	for _, key := range []string{"content", "name", "title", "text"} {
		if value, ok := body[key].(string); ok && strings.TrimSpace(value) == "" {
			return fmt.Errorf("%s must not be blank", key)
		}
	}
	// SQL DateTime columns are UTC without offsets. Normalize every date-bearing
	// operation, including reminders whose Pydantic schema does not normalize them.
	for _, key := range []string{"due_date", "start_date", "end_date", "reminder"} {
		if value, ok := body[key].(string); ok {
			parsed, err := time.Parse(time.RFC3339Nano, value)
			if err != nil {
				return fmt.Errorf("%s must be a timezone-aware ISO 8601 datetime", key)
			}
			body[key] = parsed.UTC().Format("2006-01-02T15:04:05.999999")
		}
	}
	return nil
}

func paginateTasks(result any, args map[string]any) (any, error) {
	items, ok := result.([]any)
	if !ok {
		return nil, fmt.Errorf("invalid task list response")
	}
	text, _ := args["text"].(string)
	status, _ := args["status"].(string)
	text = strings.ToLower(text)
	filtered := make([]any, 0, len(items))
	for _, item := range items {
		task, ok := item.(map[string]any)
		if !ok {
			continue
		}
		if status != "" && task["status"] != status {
			continue
		}
		content, _ := task["content"].(string)
		description, _ := task["description"].(string)
		if text != "" && !strings.Contains(strings.ToLower(content+" "+description), text) {
			continue
		}
		filtered = append(filtered, item)
	}
	// The application API has no order clause. Use IDs for deterministic pages.
	sort.SliceStable(filtered, func(i, j int) bool {
		a, _ := filtered[i].(map[string]any)["id"].(float64)
		b, _ := filtered[j].(map[string]any)["id"].(float64)
		return a < b
	})
	offset := intArg(args, "offset", 0)
	limit := intArg(args, "limit", 50)
	if offset < 0 || limit < 1 || limit > 100 {
		return nil, fmt.Errorf("invalid pagination")
	}
	start := min(offset, len(filtered))
	end := min(start+limit, len(filtered))
	var next any
	if end < len(filtered) {
		next = end
	}
	return map[string]any{"items": filtered[start:end], "total": len(filtered), "next_offset": next}, nil
}

func intArg(args map[string]any, key string, fallback int) int {
	if value, ok := args[key]; ok {
		n, err := strconv.Atoi(fmt.Sprint(value))
		if err == nil {
			return n
		}
	}
	return fallback
}

func voice(ctx context.Context, c *jotty.Client, args map[string]any) (any, error) {
	encoded, _ := args["audio_base64"].(string)
	if len(encoded) > 6990508 {
		return nil, fmt.Errorf("audio exceeds 5 MiB")
	}
	audio, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || len(audio) == 0 || len(audio) > 5<<20 {
		return nil, fmt.Errorf("audio must be valid base64 containing 1 byte to 5 MiB")
	}
	filename, _ := args["filename"].(string)
	if strings.ContainsAny(filename, "/\\\r\n\x00") || filename == "." || filename == ".." {
		return nil, fmt.Errorf("filename must be a simple audio filename")
	}
	contentType, _ := args["mime_type"].(string)
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	header := textproto.MIMEHeader{}
	header.Set("Content-Disposition", mime.FormatMediaType("form-data", map[string]string{"name": "file", "filename": filename}))
	header.Set("Content-Type", contentType)
	part, err := writer.CreatePart(header)
	if err != nil {
		return nil, fmt.Errorf("could not create audio upload")
	}
	if _, err = part.Write(audio); err != nil {
		return nil, err
	}
	if err = writer.Close(); err != nil {
		return nil, err
	}
	return c.Do(ctx, "POST", "/ingest/voice", nil, body.Bytes(), writer.FormDataContentType())
}
