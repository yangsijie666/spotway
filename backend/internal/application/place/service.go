package place

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"time"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/place"
	"golang.org/x/sync/singleflight"
)

const (
	searchCacheTTL  = 6 * time.Hour
	reverseCacheTTL = 24 * time.Hour
)

type Service struct {
	amap   domain.ProviderClient
	google domain.ProviderClient
	cache  domain.CacheRepository
	tz     domain.TimezoneResolver
	sf     singleflight.Group
	now    func() time.Time
}

func NewService(amap, google domain.ProviderClient, cache domain.CacheRepository, tz domain.TimezoneResolver) *Service {
	return &Service{
		amap:   amap,
		google: google,
		cache:  cache,
		tz:     tz,
		now:    func() time.Time { return time.Now().UTC() },
	}
}

func (s *Service) ResolveTimezoneFromCoords(lat, lng float64) string {
	if s.tz == nil || domain.ValidateCoords(lat, lng) != nil {
		return ""
	}
	return s.tz.ResolveTimezone(lat, lng)
}

func (s *Service) SearchPlaces(ctx context.Context, rawQuery string, biasLat, biasLng *float64, rawProvider string) (domain.SearchResult, error) {
	query := strings.TrimSpace(rawQuery)
	if query == "" || len([]rune(query)) > 120 {
		return domain.SearchResult{}, domain.ErrEmptyQuery
	}
	provider, err := normalizeProvider(rawProvider)
	if err != nil {
		return domain.SearchResult{}, err
	}
	if biasLat != nil && biasLng != nil {
		if err := domain.ValidateCoords(*biasLat, *biasLng); err != nil {
			return domain.SearchResult{}, err
		}
	}

	cacheKey := buildSearchCacheKey(provider, query, biasLat, biasLng)
	if s.cache != nil {
		if cached, hit, err := s.cache.Get(ctx, cacheKey, s.now()); err == nil && hit {
			var res domain.SearchResult
			if json.Unmarshal(cached, &res) == nil {
				return res, nil
			}
		}
	}

	val, err, _ := s.sf.Do(cacheKey, func() (any, error) {
		order := s.providerOrder(provider, biasLat, biasLng)
		var lastErr error
		for i, p := range order {
			if p == nil || !p.Configured() {
				continue
			}
			cands, err := p.Search(ctx, query, biasLat, biasLng)
			if err != nil {
				lastErr = err
				slog.Warn("place search provider failed",
					"provider", p.Name(),
					"fallback_index", i,
					"error", err,
				)
				continue
			}
			for idx := range cands {
				cands[idx].Timezone = s.ResolveTimezoneFromCoords(cands[idx].Lat, cands[idx].Lng)
			}
			res := domain.SearchResult{
				ProviderUsed: p.Name(),
				Candidates:   cands,
			}
			if s.cache != nil {
				if payload, merr := json.Marshal(res); merr == nil {
					_ = s.cache.Set(ctx, cacheKey, payload, s.now().Add(searchCacheTTL))
				}
			}
			return res, nil
		}
		if lastErr != nil {
			slog.Error("all place search providers unavailable", "error", lastErr)
		}
		return domain.SearchResult{}, domain.ErrPlaceUpstreamDown
	})
	if err != nil {
		return domain.SearchResult{}, err
	}
	return val.(domain.SearchResult), nil
}

func (s *Service) ReverseGeocode(ctx context.Context, lat, lng float64, rawProvider string) (domain.ReverseResult, error) {
	if err := domain.ValidateCoords(lat, lng); err != nil {
		return domain.ReverseResult{}, err
	}
	provider, err := normalizeProvider(rawProvider)
	if err != nil {
		return domain.ReverseResult{}, err
	}

	cacheKey := fmt.Sprintf("rev:%s:%.4f:%.4f", provider, lat, lng)
	if s.cache != nil {
		if cached, hit, err := s.cache.Get(ctx, cacheKey, s.now()); err == nil && hit {
			var res domain.ReverseResult
			if json.Unmarshal(cached, &res) == nil {
				res.Lat = lat
				res.Lng = lng
				return res, nil
			}
		}
	}

	val, err, _ := s.sf.Do(cacheKey, func() (any, error) {
		order := s.providerOrder(provider, &lat, &lng)
		var lastErr error
		for i, p := range order {
			if p == nil || !p.Configured() {
				continue
			}
			res, err := p.Reverse(ctx, lat, lng)
			if err != nil {
				lastErr = err
				slog.Warn("place reverse provider failed",
					"provider", p.Name(),
					"fallback_index", i,
					"error", err,
				)
				continue
			}
			res.Lat = lat
			res.Lng = lng
			res.Provider = p.Name()
			res.Timezone = s.ResolveTimezoneFromCoords(lat, lng)
			if s.cache != nil {
				if payload, merr := json.Marshal(res); merr == nil {
					_ = s.cache.Set(ctx, cacheKey, payload, s.now().Add(reverseCacheTTL))
				}
			}
			return res, nil
		}
		if lastErr != nil {
			slog.Error("all place reverse providers unavailable", "error", lastErr)
		}
		return domain.ReverseResult{}, domain.ErrPlaceUpstreamDown
	})
	if err != nil {
		return domain.ReverseResult{}, err
	}
	return val.(domain.ReverseResult), nil
}

func (s *Service) PurgeExpiredCacheBatch(ctx context.Context, limit int) (int64, error) {
	if s.cache == nil {
		return 0, nil
	}
	return s.cache.PurgeExpiredBatch(ctx, s.now(), limit)
}

func (s *Service) providerOrder(provider string, biasLat, biasLng *float64) []domain.ProviderClient {
	switch provider {
	case domain.ProviderAmap:
		return []domain.ProviderClient{s.amap, s.google}
	case domain.ProviderGoogle:
		return []domain.ProviderClient{s.google, s.amap}
	default:
		if biasLat != nil && biasLng != nil && domain.IsInMainlandChina(*biasLat, *biasLng) {
			return []domain.ProviderClient{s.amap, s.google}
		}
		return []domain.ProviderClient{s.google, s.amap}
	}
}

func normalizeProvider(raw string) (string, error) {
	p := strings.ToLower(strings.TrimSpace(raw))
	if p == "" || p == domain.ProviderAuto {
		return domain.ProviderAuto, nil
	}
	if p == domain.ProviderAmap || p == domain.ProviderGoogle {
		return p, nil
	}
	return "", domain.ErrInvalidProvider
}

func buildSearchCacheKey(provider, query string, biasLat, biasLng *float64) string {
	normQ := strings.ToLower(strings.Join(strings.Fields(query), " "))
	latStr, lngStr := "none", "none"
	if biasLat != nil && biasLng != nil {
		latStr = fmt.Sprintf("%.2f", *biasLat)
		lngStr = fmt.Sprintf("%.2f", *biasLng)
	}
	key := fmt.Sprintf("search:%s:%s:%s:%s", provider, normQ, latStr, lngStr)
	if len(key) > 200 {
		key = key[:200]
	}
	return key
}
