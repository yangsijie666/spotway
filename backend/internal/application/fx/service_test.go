package fx

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type stubFxProvider struct {
	mu    sync.Mutex
	rates map[string]float64
	err   error
	calls atomic.Int32
}

func (s *stubFxProvider) FetchLatestCNYRates(_ context.Context) (map[string]float64, error) {
	s.calls.Add(1)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.err != nil {
		return nil, s.err
	}
	out := make(map[string]float64, len(s.rates))
	for k, v := range s.rates {
		out[k] = v
	}
	return out, nil
}

type memFxRepo struct {
	mu        sync.Mutex
	rates     map[string]float64
	updatedAt time.Time
	loadCalls atomic.Int32
}

func (m *memFxRepo) UpsertSnapshotWithXactLock(_ context.Context, rates map[string]float64, _ string, now time.Time) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.rates = make(map[string]float64, len(rates))
	for k, v := range rates {
		m.rates[k] = v
	}
	m.updatedAt = now
	return true, nil
}
func (m *memFxRepo) LoadSnapshot(_ context.Context) (map[string]float64, time.Time, error) {
	m.loadCalls.Add(1)
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make(map[string]float64, len(m.rates))
	for k, v := range m.rates {
		out[k] = v
	}
	return out, m.updatedAt, nil
}

func TestFxService_CacheHitSyncAndStaticFallback(t *testing.T) {
	var clkMu sync.Mutex
	now := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)

	repo := &memFxRepo{}
	prov := &stubFxProvider{err: errors.New("network down")}
	svc := NewService(repo, prov)
	svc.now = func() time.Time {
		clkMu.Lock()
		defer clkMu.Unlock()
		return now
	}

	// 1. Empty DB + failing upstream -> returns positive 7-currency static fallback
	rates1 := svc.GetLatestRates(context.Background())
	if len(rates1) != 7 || rates1["CNY"] != 1.0 || rates1["JPY"] <= 0 {
		t.Fatalf("expected valid 7-currency static fallback, got %+v", rates1)
	}
	// Wait for any background sync goroutine to finish before switching provider
	for svc.syncing.Load() {
		time.Sleep(time.Millisecond)
	}

	// 2. Subsequent sync with live provider updates 7-row snapshot & refreshes cache
	prov.mu.Lock()
	prov.err = nil
	prov.rates = map[string]float64{
		"CNY": 1.0, "JPY": 0.049, "USD": 7.15, "EUR": 7.75, "HKD": 0.92, "THB": 0.21, "KRW": 0.0051,
	}
	prov.mu.Unlock()

	if err := svc.SyncDailyRates(context.Background()); err != nil {
		t.Fatalf("SyncDailyRates failed: %v", err)
	}

	loadsBefore := repo.loadCalls.Load()
	rates2 := svc.GetLatestRates(context.Background())
	if rates2["JPY"] != 0.049 {
		t.Fatalf("expected synced JPY 0.049, got %v", rates2["JPY"])
	}
	if repo.loadCalls.Load() != loadsBefore {
		t.Fatalf("expected 1h in-memory cache hit without hitting DB")
	}

	// 3. After 61 minutes, cache expires and reads from DB snapshot
	clkMu.Lock()
	now = now.Add(61 * time.Minute)
	clkMu.Unlock()
	rates3 := svc.GetLatestRates(context.Background())
	if rates3["JPY"] != 0.049 || repo.loadCalls.Load() != loadsBefore+1 {
		t.Fatalf("expected DB reload after 1h TTL: rate=%v loads=%d", rates3["JPY"], repo.loadCalls.Load())
	}
}
