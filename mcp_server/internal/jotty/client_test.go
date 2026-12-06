package jotty

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestMappingAndNoReplay(t *testing.T) {
	var calls atomic.Int32
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path != "/api/external/tasks/2" || r.Header.Get("Authorization") != "Bearer jty_secret" || r.URL.Query().Get("q") != "a & b" {
			t.Error("bad request")
		}
		b, _ := io.ReadAll(r.Body)
		if string(b) != `{"description":null,"is_favorite":false,"priority":0}` {
			t.Error(string(b))
		}
		w.WriteHeader(401)
	}))
	defer s.Close()
	c := New(s.URL, "jty_secret", time.Second)
	_, err := c.Do(context.Background(), "PATCH", "/tasks/2", url.Values{"q": {"a & b"}}, []byte(`{"description":null,"is_favorite":false,"priority":0}`), "application/json")
	if err == nil || calls.Load() != 1 || strings.Contains(err.Error(), "jty_secret") {
		t.Fatalf("%v %d", err, calls.Load())
	}
}

func TestLimitsRedirectsCancellation(t *testing.T) {
	var leaked atomic.Bool
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { leaked.Store(true) }))
	defer other.Close()
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/external/redirect":
			http.Redirect(w, r, other.URL, 302)
		case "/api/external/large":
			_, _ = io.Copy(w, strings.NewReader(strings.Repeat("x", MaxResponseBytes+1)))
		case "/api/external/secret":
			http.Error(w, "password=jty_secret traceback", 500)
		case "/api/external/writes":
			w.WriteHeader(403)
			_, _ = w.Write([]byte(`{"detail":"External API write operations are disabled"}`))
		default:
			_, _ = w.Write([]byte(`[1,2]`))
		}
	}))
	defer s.Close()
	c := New(s.URL, "jty_secret", time.Second)
	for _, p := range []string{"/redirect", "/large", "/secret", "/writes", "/../auth"} {
		_, err := c.Do(context.Background(), "GET", p, nil, nil, "")
		if err == nil || strings.Contains(err.Error(), "jty_secret") {
			t.Fatalf("%s %v", p, err)
		}
	}
	if leaked.Load() {
		t.Fatal("redirect forwarded credentials")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := c.Do(ctx, "GET", "/tasks", nil, nil, ""); err == nil {
		t.Fatal("cancellation ignored")
	}
	if v, err := c.Do(context.Background(), "GET", "/tasks", nil, nil, ""); err != nil || len(v.([]any)) != 2 {
		t.Fatalf("%v %v", v, err)
	}
}
