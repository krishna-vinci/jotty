package config

import "testing"

func TestConfig(t *testing.T) {
	t.Setenv("JOTTY_BASE_URL", "http://backend:8000")
	t.Setenv("JOTTY_API_TOKEN", "jty_test")
	t.Setenv("JOTTY_MCP_LAYERS", "")
	t.Setenv("JOTTY_MCP_TRANSPORT", "stdio")
	c, err := Load()
	if err != nil || !c.Layers[1] || c.Layers[2] {
		t.Fatalf("default: %+v %v", c, err)
	}
	for key, values := range map[string][]string{"JOTTY_BASE_URL": {"http://a:b@host", "http://host/path", "http://host?key=x", "file:///tmp/x"}, "JOTTY_API_TOKEN": {"", "session_jwt", "jty_\r\nx"}, "JOTTY_MCP_LAYERS": {"4", "1,", "x"}, "JOTTY_MCP_PORT": {"0", "65536", "x"}, "JOTTY_MCP_TIMEOUT": {"0", "-1", "NaN", "+Inf", "601"}, "JOTTY_MCP_TRANSPORT": {"sse"}} {
		for _, v := range values {
			t.Run(key+"="+v, func(t *testing.T) {
				if key == "JOTTY_API_TOKEN" && v == "" {
					t.Setenv(key, v)
				} else {
					t.Setenv(key, v)
				}
				if _, err := Load(); err == nil {
					t.Fatal("expected invalid config")
				}
			})
		}
	}
	t.Setenv("JOTTY_MCP_TRANSPORT", "http")
	t.Setenv("JOTTY_MCP_HTTP_TOKEN", "")
	if _, err := Load(); err == nil {
		t.Fatal("HTTP without secret")
	}
	t.Setenv("JOTTY_MCP_HTTP_TOKEN", "01234567890123456789012345678901")
	if _, err := Load(); err != nil {
		t.Fatal(err)
	}
}
