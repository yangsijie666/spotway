package place

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/place"
)

type fakeProvider struct {
	name       string
	configured bool
	calls      atomic.Int32
	searchFn   func(ctx context.Context, q string) ([]domain.Candidate, error)
	reverseFn  func(ctx context.Context, lat, lng float64) (domain.ReverseResult, error)
}

func (f *fakeProvider) Name() string     { return f.name }
func (f *fakeProvider) Configured() bool { return f.configured }
func (f *fakeProvider) Search(ctx context.Context, q string, _, _ *float64) ([]domain.Candidate, error) {
	f.calls.Add(1)
	if f.searchFn != nil {
		return f.searchFn(ctx, q)
	}
	return nil, errors.New("not implemented")
}
func (f *fakeProvider) Reverse(ctx context.Context, lat, lng float64) (domain.ReverseResult, error) {
	f.calls.Add(1)
	if f.reverseFn != nil {
		return f.reverseFn(ctx, lat, lng)
	}
	return domain.ReverseResult{}, errors.New("not implemented")
}

type fakeTZ struct{}

func (fakeTZ) ResolveTimezone(lat, lng float64) string {
	if lat > 34 && lat < 36 && lng > 135 && lng < 140 {
		return "Asia/Tokyo"
	}
	return "Asia/Shanghai"
}

type memPlaceCache struct {
	mu      sync.Mutex
	entries map[string]struct {
		payload []byte
		exp     time.Time
	}
}

func newMemPlaceCache() *memPlaceCache {
	return &memPlaceCache{entries: map[string]struct {
		payload []byte
		exp     time.Time
	}{}}
}

func (c *memPlaceCache) Get(_ context.Context, key string, now time.Time) ([]byte, bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[key]
	if !ok || !now.Before(e.exp) {
		return nil, false, nil
	}
	return e.payload, true, nil
}
func (c *memPlaceCache) Set(_ context.Context, key string, payload []byte, exp time.Time) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.entries[key] = struct {
		payload []byte
		exp     time.Time
	}{payload: payload, exp: exp}
	return nil
}
func (c *memPlaceCache) PurgeExpiredBatch(_ context.Context, _ time.Time, _ int) (int64, error) {
	return 0, nil
}

func TestPlaceService_AmapFallbackToGoogleAndCacheHit(t *testing.T) {
	amap := &fakeProvider{
		name:       domain.ProviderAmap,
		configured: true,
		searchFn: func(_ context.Context, _ string) ([]domain.Candidate, error) {
			return nil, context.DeadlineExceeded
		},
	}
	google := &fakeProvider{
		name:       domain.ProviderGoogle,
		configured: true,
		searchFn: func(_ context.Context, _ string) ([]domain.Candidate, error) {
			return []domain.Candidate{{
				Name: "西湖", Address: "杭州", Lat: 30.242785, Lng: 120.148732, PlaceID: "g1",
			}}, nil
		},
	}
	cache := newMemPlaceCache()
	svc := NewService(amap, google, cache, fakeTZ{})

	lat, lng := 30.25, 120.15 // Mainland China bias -> tries Amap first, falls back to Google
	res, err := svc.SearchPlaces(context.Background(), "西湖", &lat, &lng, domain.ProviderAuto)
	if err != nil {
		t.Fatalf("SearchPlaces fallback failed: %v", err)
	}
	if res.ProviderUsed != domain.ProviderGoogle {
		t.Fatalf("expected provider_used=google after Amap fallback, got %q", res.ProviderUsed)
	}
	if len(res.Candidates) != 1 || res.Candidates[0].Timezone != "Asia/Shanghai" {
		t.Fatalf("expected timezone populated: %+v", res.Candidates)
	}
	if amap.calls.Load() != 1 || google.calls.Load() != 1 {
		t.Fatalf("expected 1 amap + 1 google call, got amap=%d google=%d", amap.calls.Load(), google.calls.Load())
	}

	// Second call hits cache with zero upstream calls
	res2, err := svc.SearchPlaces(context.Background(), "西湖", &lat, &lng, domain.ProviderAuto)
	if err != nil || res2.ProviderUsed != domain.ProviderGoogle {
		t.Fatalf("cached call failed: res=%+v err=%v", res2, err)
	}
	if amap.calls.Load() != 1 || google.calls.Load() != 1 {
		t.Fatalf("expected zero additional upstream calls on cache hit, got amap=%d google=%d", amap.calls.Load(), google.calls.Load())
	}
}

func TestPlaceService_BothUpstreamsFailAndCoordValidation(t *testing.T) {
	failA := &fakeProvider{name: domain.ProviderAmap, configured: true}
	failG := &fakeProvider{name: domain.ProviderGoogle, configured: true}
	svc := NewService(failA, failG, newMemPlaceCache(), fakeTZ{})

	if _, err := svc.SearchPlaces(context.Background(), "Kyoto", nil, nil, domain.ProviderAuto); !errors.Is(err, domain.ErrPlaceUpstreamDown) {
		t.Fatalf("expected ErrPlaceUpstreamDown, got %v", err)
	}
	if _, err := svc.ReverseGeocode(context.Background(), 99.0, 135.7, domain.ProviderAuto); !errors.Is(err, domain.ErrInvalidCoordinate) {
		t.Fatalf("expected ErrInvalidCoordinate for out-of-range lat, got %v", err)
	}
}
