package http

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

type countingPinger struct {
	calls atomic.Int32
}

func (p *countingPinger) Ping(_ context.Context) error {
	p.calls.Add(1)
	return nil
}

func TestRouter_EdgeSharedSecretBlocksDirectOriginBypassBeforeDB(t *testing.T) {
	pinger := &countingPinger{}
	router := NewRouter(RouterDeps{
		Health:           NewHealthHandler(pinger),
		EdgeSharedSecret: "super-secret-edge-token-32-bytes",
	})

	// 1. Missing header -> 403 and zero DB ping calls
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("missing header: want 403, got %d", rec.Code)
	}
	if pinger.calls.Load() != 0 {
		t.Fatalf("missing header should not hit DB pinger, got %d calls", pinger.calls.Load())
	}
	var env apiResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("invalid json response: %v", err)
	}
	if env.Code != CodeForbidden {
		t.Fatalf("want business code %d, got %d", CodeForbidden, env.Code)
	}

	// 2. Wrong header -> 403 and zero DB ping calls
	recWrong := httptest.NewRecorder()
	reqWrong := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	reqWrong.Header.Set(EdgeSecretHeaderName, "wrong-secret")
	router.ServeHTTP(recWrong, reqWrong)
	if recWrong.Code != http.StatusForbidden {
		t.Fatalf("wrong header: want 403, got %d", recWrong.Code)
	}
	if pinger.calls.Load() != 0 {
		t.Fatalf("wrong header should not hit DB pinger, got %d calls", pinger.calls.Load())
	}

	// 3. Matching header -> 200 and DB pinger invoked once
	recOK := httptest.NewRecorder()
	reqOK := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	reqOK.Header.Set(EdgeSecretHeaderName, "super-secret-edge-token-32-bytes")
	router.ServeHTTP(recOK, reqOK)
	if recOK.Code != http.StatusOK {
		t.Fatalf("matching header: want 200, got %d", recOK.Code)
	}
	if pinger.calls.Load() != 1 {
		t.Fatalf("matching header should hit DB pinger once, got %d", pinger.calls.Load())
	}
}

func TestRouter_EmptyEdgeSharedSecretAllowsLocalDevTraffic(t *testing.T) {
	pinger := &countingPinger{}
	router := NewRouter(RouterDeps{
		Health:           NewHealthHandler(pinger),
		EdgeSharedSecret: "",
	})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("empty edge secret: want 200, got %d", rec.Code)
	}
	if pinger.calls.Load() != 1 {
		t.Fatalf("expected 1 DB ping call, got %d", pinger.calls.Load())
	}
}
