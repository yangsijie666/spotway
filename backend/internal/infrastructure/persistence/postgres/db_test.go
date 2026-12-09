package postgres

import (
	"context"
	"testing"
	"time"
)

func TestNewPool_DefaultsAndMinConnsClamping(t *testing.T) {
	_, dsn := openTestConn(t)
	ctx := context.Background()

	defaultPool, err := NewPool(ctx, dsn, 0)
	if err != nil {
		t.Fatalf("NewPool default failed: %v", err)
	}
	defer defaultPool.Close()

	cfg := defaultPool.Config()
	if cfg.MaxConns != 25 {
		t.Fatalf("expected default MaxConns 25, got %d", cfg.MaxConns)
	}
	if cfg.MinConns != 4 {
		t.Fatalf("expected default MinConns 4, got %d", cfg.MinConns)
	}
	if cfg.MaxConnLifetimeJitter != 5*time.Minute {
		t.Fatalf("expected MaxConnLifetimeJitter 5m, got %v", cfg.MaxConnLifetimeJitter)
	}

	cliPool, err := NewPool(ctx, dsn, 1)
	if err != nil {
		t.Fatalf("NewPool with maxConns=1 (CLI) failed: %v", err)
	}
	defer cliPool.Close()

	cliCfg := cliPool.Config()
	if cliCfg.MaxConns != 1 || cliCfg.MinConns != 1 {
		t.Fatalf("expected CLI pool MaxConns=1 MinConns=1, got MaxConns=%d MinConns=%d", cliCfg.MaxConns, cliCfg.MinConns)
	}
}
