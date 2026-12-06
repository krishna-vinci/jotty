package jotty

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const MaxResponseBytes = 8 << 20

type Client struct {
	baseURL, token string
	http           *http.Client
}

func New(baseURL, token string, timeout time.Duration) *Client {
	return &Client{strings.TrimRight(baseURL, "/"), token, &http.Client{Timeout: timeout, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

// Do calls only the dedicated integration API. Mutations are never retried.
func (c *Client) Do(ctx context.Context, method, path string, query url.Values, body []byte, contentType string) (any, error) {
	if !strings.HasPrefix(path, "/") || strings.ContainsAny(path, "?#\\") || strings.Contains(path, "..") || strings.Contains(path, "//") {
		return nil, errors.New("invalid API path")
	}
	target := c.baseURL + "/api/external" + path
	if len(query) > 0 {
		target += "?" + query.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, target, bytes.NewReader(body))
	if err != nil {
		return nil, errors.New("could not construct API request")
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Accept", "application/json")
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, errors.New("could not reach Jotty; check JOTTY_BASE_URL and request timeout")
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, MaxResponseBytes+1))
	if err != nil {
		return nil, errors.New("could not read Jotty response")
	}
	if len(raw) > MaxResponseBytes {
		return nil, errors.New("Jotty response exceeds 8 MiB; narrow the request")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, c.apiError(resp.StatusCode, raw)
	}
	if len(raw) == 0 {
		return map[string]any{"ok": true}, nil
	}
	var result any
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, errors.New("Jotty returned invalid JSON")
	}
	return result, nil
}

func (c *Client) apiError(status int, raw []byte) error {
	switch status {
	case 401:
		return errors.New("Jotty authentication failed: create a valid, unexpired personal token in Settings > External API and set JOTTY_API_TOKEN")
	case 403:
		var e struct {
			Detail string `json:"detail"`
		}
		_ = json.Unmarshal(raw, &e)
		if strings.Contains(strings.ToLower(e.Detail), "write") {
			return errors.New("Jotty external API write operations are disabled; enable Allow write operations in Settings > External API")
		}
		if strings.Contains(strings.ToLower(e.Detail), "disabled") {
			return errors.New("Jotty external API or account is disabled; check Settings > External API and account status")
		}
		return errors.New("Jotty denied this operation: your account lacks permission")
	case 404:
		return errors.New("Jotty resource was not found or is not accessible to this account")
	case 409:
		return errors.New("Jotty reported a conflict; check for an existing name, membership, or assignment")
	case 422:
		// Validation paths are useful; raw input values may contain credentials.
		var e struct {
			Detail []struct {
				Loc  []any  `json:"loc"`
				Type string `json:"type"`
			} `json:"detail"`
		}
		if json.Unmarshal(raw, &e) == nil && len(e.Detail) > 0 {
			d := e.Detail[0]
			return fmt.Errorf("Jotty validation failed at %v (%s)", d.Loc, d.Type)
		}
		return errors.New("Jotty rejected the supplied fields; check dates, recurrence, and required values")
	default:
		return fmt.Errorf("Jotty API returned HTTP %d; check server health and logs", status)
	}
}
