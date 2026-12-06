package config

import (
	"fmt"
	"math"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	BaseURL, APIToken, Transport, Host, HTTPToken string
	Port                                          int
	Timeout                                       time.Duration
	Layers                                        map[int]bool
}

func Load() (*Config, error) {
	c := &Config{BaseURL: strings.TrimRight(os.Getenv("JOTTY_BASE_URL"), "/"), APIToken: os.Getenv("JOTTY_API_TOKEN"), Transport: env("JOTTY_MCP_TRANSPORT", "stdio"), Host: env("JOTTY_MCP_HOST", "127.0.0.1"), HTTPToken: os.Getenv("JOTTY_MCP_HTTP_TOKEN"), Layers: map[int]bool{}}
	u, err := url.Parse(c.BaseURL)
	if err != nil || u == nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Path != "" {
		return nil, fmt.Errorf("JOTTY_BASE_URL must be an http(s) origin without credentials, path, query, or fragment")
	}
	if !strings.HasPrefix(c.APIToken, "jty_") || len(c.APIToken) <= 4 || strings.ContainsAny(c.APIToken, "\r\n \t") {
		return nil, fmt.Errorf("JOTTY_API_TOKEN must be a personal jty_ token from Settings > External API")
	}
	for _, part := range strings.Split(env("JOTTY_MCP_LAYERS", "1"), ",") {
		n, e := strconv.Atoi(strings.TrimSpace(part))
		if e != nil || n < 1 || n > 3 {
			return nil, fmt.Errorf("JOTTY_MCP_LAYERS must contain comma-separated numbers 1-3")
		}
		c.Layers[n] = true
	}
	c.Port, err = strconv.Atoi(env("JOTTY_MCP_PORT", "8923"))
	if err != nil || c.Port < 1 || c.Port > 65535 {
		return nil, fmt.Errorf("JOTTY_MCP_PORT must be an integer from 1 to 65535")
	}
	seconds, err := strconv.ParseFloat(env("JOTTY_MCP_TIMEOUT", "90"), 64)
	if err != nil || math.IsNaN(seconds) || math.IsInf(seconds, 0) || seconds <= 0 || seconds > 600 {
		return nil, fmt.Errorf("JOTTY_MCP_TIMEOUT must be between 0 and 600 seconds")
	}
	c.Timeout = time.Duration(seconds * float64(time.Second))
	if c.Transport != "http" && c.Transport != "stdio" {
		return nil, fmt.Errorf("transport must be stdio or http")
	}
	if c.Transport == "http" && (len(c.HTTPToken) < 32 || strings.ContainsAny(c.HTTPToken, "\r\n \t")) {
		return nil, fmt.Errorf("HTTP transport requires JOTTY_MCP_HTTP_TOKEN with at least 32 non-whitespace characters")
	}
	return c, nil
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
