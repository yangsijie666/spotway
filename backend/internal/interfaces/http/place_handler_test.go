package http

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	appplace "github.com/yangsijie666/spotway/backend/internal/application/place"
	domainAuth "github.com/yangsijie666/spotway/backend/internal/domain/auth"
	domainPlace "github.com/yangsijie666/spotway/backend/internal/domain/place"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/persistence/postgres"
	infraplace "github.com/yangsijie666/spotway/backend/internal/infrastructure/place"
)

type stubPlaceProvider struct {
	name       string
	configured bool
	delay      time.Duration
	cands      []domainPlace.Candidate
	rev        domainPlace.ReverseResult
	err        error
	calls      int
}

func (s *stubPlaceProvider) Name() string     { return s.name }
func (s *stubPlaceProvider) Configured() bool { return s.configured }
func (s *stubPlaceProvider) Search(ctx context.Context, _ string, _, _ *float64) ([]domainPlace.Candidate, error) {
	s.calls++
	if s.delay > 0 {
		select {
		case <-time.After(s.delay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	if s.err != nil {
		return nil, s.err
	}
	return s.cands, nil
}
func (s *stubPlaceProvider) Reverse(ctx context.Context, lat, lng float64) (domainPlace.ReverseResult, error) {
	s.calls++
	if s.err != nil {
		return domainPlace.ReverseResult{}, s.err
	}
	r := s.rev
	r.Lat, r.Lng = lat, lng
	return r, nil
}

func TestPlaceHandler_ContractCacheFallbackErrorsAndRateLimit(t *testing.T) {
	tz, err := infraplace.NewTZFResolver()
	if err != nil {
		t.Fatalf("NewTZFResolver: %v", err)
	}

	var cacheRepo domainPlace.CacheRepository
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:5432/spotway?sslmode=disable"
	}
	if pool, err := postgres.NewPool(context.Background(), dsn, 3); err == nil {
		defer pool.Close()
		_, _ = pool.Exec(context.Background(), `DELETE FROM place_cache WHERE cache_key LIKE 'search:%test_inoichi%' OR cache_key LIKE 'rev:%35.0019%'`)
		cacheRepo = postgres.NewPlaceCacheRepository(pool)
	}

	amap := &stubPlaceProvider{name: domainPlace.ProviderAmap, configured: true, err: context.DeadlineExceeded}
	google := &stubPlaceProvider{
		name:       domainPlace.ProviderGoogle,
		configured: true,
		cands: []domainPlace.Candidate{{
			Name: "麺屋 猪一", Address: "京都市下京区", Lat: 35.00192, Lng: 135.76695, PlaceID: "ChIJ_test",
		}},
		rev: domainPlace.ReverseResult{
			Name: "麺屋 猪一", Address: "京都市下京区", PlaceID: "ChIJ_test", Provider: domainPlace.ProviderGoogle,
		},
	}

	svc := appplace.NewService(amap, google, cacheRepo, tz)
	h := NewPlaceHandler(svc)
	limiter := NewUserRateLimiter(30)

	user, _ := domainAuth.NewUser("place-tester@spotway.app", "Tester", "", time.Now())
	withUser := func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			next.ServeHTTP(w, r.WithContext(ContextWithUser(r.Context(), user)))
		})
	}

	mux := http.NewServeMux()
	mux.Handle("GET /api/v1/places/search", withUser(limiter.Middleware(http.HandlerFunc(h.Search))))
	mux.Handle("GET /api/v1/places/reverse", withUser(limiter.Middleware(http.HandlerFunc(h.Reverse))))

	// 1. Search verifies top-level provider_used, timezone, and NO degraded / candidates[].provider
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/places/search?q=test_inoichi&lat=35.008&lng=135.762&provider=auto", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", rec.Code, rec.Body.String())
	}
	var env map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	data := env["data"].(map[string]any)
	if data["provider_used"] != "google" {
		t.Fatalf("expected provider_used=google, got %v", data["provider_used"])
	}
	if _, hasDegraded := data["degraded"]; hasDegraded {
		t.Fatalf("degraded field must not be present in search response")
	}
	cand := data["candidates"].([]any)[0].(map[string]any)
	if cand["timezone"] != "Asia/Tokyo" {
		t.Fatalf("expected Asia/Tokyo timezone, got %v", cand["timezone"])
	}
	if _, hasProv := cand["provider"]; hasProv {
		t.Fatalf("candidates[].provider must not be present")
	}

	// 2. Out-of-range coordinates -> 400 code=50002
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/places/reverse?lat=95&lng=135.7", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid coords, got %d", rec.Code)
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	if int(env["code"].(float64)) != CodeInvalidCoordinate {
		t.Fatalf("expected code 50002, got %v", env["code"])
	}

	// 3. Invalid provider -> 400 code=10001
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/places/search?q=test&provider=osm", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid provider, got %d", rec.Code)
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	if int(env["code"].(float64)) != CodeInvalidArgument {
		t.Fatalf("expected code 10001, got %v", env["code"])
	}

	// 4. Both upstreams down -> 503 code=50001
	downSvc := appplace.NewService(
		&stubPlaceProvider{name: domainPlace.ProviderAmap, configured: true, err: context.DeadlineExceeded},
		&stubPlaceProvider{name: domainPlace.ProviderGoogle, configured: true, err: context.DeadlineExceeded},
		nil, tz,
	)
	downHandler := NewPlaceHandler(downSvc)
	rec = httptest.NewRecorder()
	downHandler.Search(rec, httptest.NewRequest(http.MethodGet, "/api/v1/places/search?q=kyoto", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when all upstreams fail, got %d", rec.Code)
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	if int(env["code"].(float64)) != CodePlaceUpstreamDown {
		t.Fatalf("expected code 50001, got %v", env["code"])
	}

	// 5. Per-user rate limit: exceeding 30 req/min returns 429 code=10002
	tightLimiter := NewUserRateLimiter(2)
	rlMux := http.NewServeMux()
	rlMux.Handle("GET /api/v1/places/reverse", withUser(tightLimiter.Middleware(http.HandlerFunc(h.Reverse))))
	for i := 0; i < 2; i++ {
		r := httptest.NewRecorder()
		rlMux.ServeHTTP(r, httptest.NewRequest(http.MethodGet, "/api/v1/places/reverse?lat=35.00192&lng=135.76695", nil))
		if r.Code != http.StatusOK {
			t.Fatalf("call %d expected 200, got %d", i+1, r.Code)
		}
	}
	r3 := httptest.NewRecorder()
	rlMux.ServeHTTP(r3, httptest.NewRequest(http.MethodGet, "/api/v1/places/reverse?lat=35.00192&lng=135.76695", nil))
	if r3.Code != http.StatusTooManyRequests {
		t.Fatalf("3rd call expected 429, got %d", r3.Code)
	}
	_ = json.Unmarshal(r3.Body.Bytes(), &env)
	if int(env["code"].(float64)) != CodeRateLimited {
		t.Fatalf("expected code 10002, got %v", env["code"])
	}
}
