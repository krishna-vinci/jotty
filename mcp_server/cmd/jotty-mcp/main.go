package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/krishna/jotty-mcp/internal/config"
	"github.com/krishna/jotty-mcp/internal/server"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func main() { os.Exit(run()) }
func run() int {
	transport := flag.String("transport", "", "stdio (default) or http")
	for flagName, envName := range map[string]string{"host": "JOTTY_MCP_HOST", "port": "JOTTY_MCP_PORT", "base-url": "JOTTY_BASE_URL", "layers": "JOTTY_MCP_LAYERS", "timeout": "JOTTY_MCP_TIMEOUT"} {
		flag.Func(flagName, "Override "+envName, func(value string) error { return os.Setenv(envName, value) })
	}
	flag.Parse()
	if *transport != "" {
		_ = os.Setenv("JOTTY_MCP_TRANSPORT", *transport)
	}
	cfg, err := config.Load()
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		return 2
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	srv := server.Build(cfg)
	if cfg.Transport == "stdio" {
		if err := srv.Run(ctx, &mcp.StdioTransport{}); err != nil && !errors.Is(err, context.Canceled) {
			fmt.Fprintln(os.Stderr, "stdio MCP session failed")
			return 1
		}
		return 0
	}
	httpServer := &http.Server{Addr: net.JoinHostPort(cfg.Host, strconv.Itoa(cfg.Port)), Handler: server.HTTPHandler(srv, cfg.HTTPToken), ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 20 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = httpServer.Shutdown(shutdown)
	}()
	fmt.Fprintln(os.Stderr, "Jotty MCP listening on", httpServer.Addr)
	if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		fmt.Fprintln(os.Stderr, "HTTP MCP service failed:", err)
		return 1
	}
	return 0
}
