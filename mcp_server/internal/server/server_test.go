package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/krishna/jotty-mcp/internal/config"
	"github.com/krishna/jotty-mcp/internal/tools"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const testHTTPToken = "01234567890123456789012345678901"

func fixture(t *testing.T, layers map[int]bool) (*mcp.ClientSession, *httptest.Server) {
	t.Helper()
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer jty_fixture" {
			t.Error("missing personal token")
		}
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/api/external/tasks" && r.Method == "GET" {
			_, _ = w.Write([]byte(`[{"id":1,"content":"Pay bill","description":"Rent","status":"pending"},{"id":2,"content":"Call","status":"completed"},{"id":3,"content":"PAY fee","status":"pending"}]`))
			return
		}
		if r.URL.Path == "/api/external/notifications/telegram" && r.Method == "GET" {
			_, _ = w.Write([]byte(`{"notifications_enabled":true,"reminder_notifications":false,"subscription_notifications":true,"daily_digest_enabled":false,"quiet_hours_start":"22:00","quiet_hours_end":"06:00","webhook_url":"secret-webhook"}`))
			return
		}
		var body any
		if strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/") {
			if err := r.ParseMultipartForm(6 << 20); err != nil {
				t.Error(err)
			}
			f, h, err := r.FormFile("file")
			if err != nil {
				t.Error(err)
			} else {
				data, _ := io.ReadAll(f)
				f.Close()
				body = map[string]any{"filename": h.Filename, "mime": h.Header.Get("Content-Type"), "audio": string(data)}
			}
		} else if r.Body != nil {
			_ = json.NewDecoder(r.Body).Decode(&body)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"path": r.URL.Path, "method": r.Method, "query": r.URL.Query(), "body": body})
	}))
	t.Cleanup(backend.Close)
	cfg := &config.Config{BaseURL: backend.URL, APIToken: "jty_fixture", Layers: layers, Timeout: time.Second}
	a, b := mcp.NewInMemoryTransports()
	ctx := context.Background()
	ss, err := Build(cfg).Connect(ctx, a, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ss.Close() })
	session, err := mcp.NewClient(&mcp.Implementation{Name: "test"}, nil).Connect(ctx, b, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { session.Close() })
	return session, backend
}

func invoke(t *testing.T, s *mcp.ClientSession, name string, args map[string]any) map[string]any {
	t.Helper()
	result, err := s.CallTool(context.Background(), &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		t.Fatal(err)
	}
	if result.IsError {
		t.Fatalf("%s: %v", name, result.Content)
	}
	var value map[string]any
	if err := json.Unmarshal([]byte(result.Content[0].(*mcp.TextContent).Text), &value); err != nil {
		t.Fatal(err)
	}
	return value
}

func TestLayersSchemasAndAnnotations(t *testing.T) {
	for _, layers := range []map[int]bool{{1: true}, {1: true, 2: true}, {1: true, 2: true, 3: true}, {3: true}} {
		s, _ := fixture(t, layers)
		listed, err := s.ListTools(context.Background(), nil)
		if err != nil {
			t.Fatal(err)
		}
		expected := 0
		for _, op := range tools.Operations() {
			if layers[op.Layer] {
				expected++
			}
		}
		if layers[1] {
			expected++
		}
		if layers[2] {
			expected += 2
		}
		if len(listed.Tools) != expected {
			t.Fatalf("got %d expected %d", len(listed.Tools), expected)
		}
		for _, tool := range listed.Tools {
			if tool.Annotations == nil {
				t.Fatal("missing annotations")
			}
			if strings.HasPrefix(tool.Name, "delete_") || tool.Name == "create_backup" || tool.Name == "share_project_user" {
				if tool.Annotations.DestructiveHint == nil || !*tool.Annotations.DestructiveHint {
					t.Fatal("missing destructive hint")
				}
			}
			raw, _ := json.Marshal(tool.InputSchema)
			if strings.Contains(string(raw), `"default"`) {
				t.Fatalf("%s injects defaults", tool.Name)
			}
		}
		if !layers[2] {
			result, err := s.CallTool(context.Background(), &mcp.CallToolParams{Name: "create_task", Arguments: map[string]any{"content": "x"}})
			if err == nil && !result.IsError {
				t.Fatal("disabled mutation exposed")
			}
		}
	}
}

func TestEveryOperationMapsToAPI(t *testing.T) {
	s, _ := fixture(t, map[int]bool{1: true, 2: true, 3: true})
	for _, op := range tools.Operations() {
		t.Run(op.Name, func(t *testing.T) {
			args := map[string]any{}
			props := op.Schema["properties"].(map[string]any)
			required, _ := op.Schema["required"].([]any)
			for _, key := range required {
				name := key.(string)
				p := props[name].(map[string]any)
				switch {
				case strings.HasSuffix(name, "_id"):
					args[name] = 12
				case name == "reminder":
					args[name] = "2026-12-01T10:30:00+05:30"
				case p["type"] == "boolean":
					args[name] = false
				default:
					args[name] = "test"
				}
			}
			if op.Name == "update_task" {
				args["description"] = nil
				args["is_favorite"] = false
				args["priority"] = 0
			}
			if op.Name == "update_notification_preferences" {
				args["notifications_enabled"] = false
			}
			value := invoke(t, s, op.Name, args)
			if op.Name == "list_tasks" {
				if value["total"] != float64(3) {
					t.Fatal(value)
				}
				return
			}
			if op.Name == "get_notification_preferences" {
				if _, ok := value["webhook_url"]; ok {
					t.Fatal("webhook secret leaked")
				}
				return
			}
			wantPath := op.Path
			for _, p := range op.Parameters {
				if p.In == "path" {
					wantPath = strings.ReplaceAll(wantPath, "{"+p.Name+"}", "12")
				}
			}
			if value["path"] != "/api/external"+wantPath || value["method"] != op.Method {
				t.Fatal(value)
			}
			if op.Name == "update_task" {
				body := value["body"].(map[string]any)
				if len(body) != 3 || body["description"] != nil || body["is_favorite"] != false || body["priority"] != float64(0) {
					t.Fatal(body)
				}
			}
			if op.Name == "create_reminder" {
				body := value["body"].(map[string]any)
				if body["reminder"] != "2026-12-01T05:00:00" {
					t.Fatal(body)
				}
			}
			if op.Name == "update_notification_preferences" {
				body := value["body"].(map[string]any)
				if body["notifications_enabled"] != false || body["reminder_notifications"] != false || body["quiet_hours_start"] != "22:00" {
					t.Fatal(body)
				}
			}
		})
	}
}

func TestValidationFilteringVoiceAndCompletion(t *testing.T) {
	s, _ := fixture(t, map[int]bool{1: true, 2: true, 3: true})
	for _, tc := range []struct {
		name string
		args map[string]any
	}{{"get_task", map[string]any{"task_id": 0}}, {"get_task", map[string]any{"task_id": 1.5}}, {"create_task", map[string]any{}}, {"create_task", map[string]any{"content": "  "}}, {"update_task", map[string]any{"task_id": 1, "status": "unknown"}}, {"update_task", map[string]any{"task_id": 1, "surprise": true}}, {"list_tasks", map[string]any{"limit": 101}}, {"update_task", map[string]any{"task_id": 1, "due_date": "2026-12-01"}}, {"parse_task_voice", map[string]any{"audio_base64": "x", "filename": "a.wav", "mime_type": "audio/wav"}}, {"parse_task_voice", map[string]any{"audio_base64": "YQ==", "filename": "../a.wav", "mime_type": "audio/wav"}}} {
		r, err := s.CallTool(context.Background(), &mcp.CallToolParams{Name: tc.name, Arguments: tc.args})
		if err == nil && !r.IsError {
			t.Fatalf("invalid input accepted: %s %v", tc.name, tc.args)
		}
	}
	filtered := invoke(t, s, "list_tasks", map[string]any{"text": "pay", "status": "pending", "offset": 1, "limit": 1, "favorite": false})
	if filtered["total"] != float64(2) || len(filtered["items"].([]any)) != 1 || filtered["next_offset"] != nil {
		t.Fatal(filtered)
	}
	complete := invoke(t, s, "complete_task", map[string]any{"task_id": 1234567})
	if complete["path"] != "/api/external/tasks/1234567" || complete["body"].(map[string]any)["status"] != "completed" {
		t.Fatal(complete)
	}
	voice := invoke(t, s, "parse_task_voice", map[string]any{"audio_base64": "d2F2ZQ==", "filename": "note.wav", "mime_type": "audio/wav"})
	body := voice["body"].(map[string]any)
	if body["audio"] != "wave" || body["mime"] != "audio/wav" {
		t.Fatal(body)
	}
}

type authTransport struct{ next http.RoundTripper }

func (a authTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+testHTTPToken)
	return a.next.RoundTrip(r)
}

func TestHTTPAndStdio(t *testing.T) {
	_, backend := fixture(t, map[int]bool{1: true})
	cfg := &config.Config{BaseURL: backend.URL, APIToken: "jty_fixture", Timeout: time.Second, Layers: map[int]bool{1: true}}
	ts := httptest.NewServer(HTTPHandler(Build(cfg), testHTTPToken))
	defer ts.Close()
	for _, path := range []string{"/mcp", "/healthz"} {
		res, err := http.Get(ts.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		want := 401
		if path == "/healthz" {
			want = 200
		}
		if res.StatusCode != want {
			t.Fatal(res.StatusCode)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	session, err := mcp.NewClient(&mcp.Implementation{Name: "http-test"}, nil).Connect(ctx, &mcp.StreamableClientTransport{Endpoint: ts.URL + "/mcp", HTTPClient: &http.Client{Transport: authTransport{http.DefaultTransport}}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	invoke(t, session, "jotty_status", map[string]any{})
	if testing.Short() {
		return
	}
	bin := filepath.Join(t.TempDir(), "jotty-mcp")
	cmd := exec.Command("go", "build", "-o", bin, "./cmd/jotty-mcp")
	cmd.Dir = "../.."
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build: %s %v", output, err)
	}
	command := exec.Command(bin)
	command.Env = append(os.Environ(), "JOTTY_BASE_URL="+backend.URL, "JOTTY_API_TOKEN=jty_fixture", "JOTTY_MCP_LAYERS=1", "JOTTY_MCP_TRANSPORT=stdio")
	stdio, err := mcp.NewClient(&mcp.Implementation{Name: "stdio-test"}, nil).Connect(ctx, &mcp.CommandTransport{Command: command}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer stdio.Close()
	result := invoke(t, stdio, "jotty_status", map[string]any{})
	if result["path"] != "/api/external/status" {
		t.Fatal(fmt.Sprint(result))
	}
}
