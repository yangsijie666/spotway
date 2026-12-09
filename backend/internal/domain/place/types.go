package place

import (
	"context"
	"errors"
	"math"
	"time"
)

const (
	ProviderAuto   = "auto"
	ProviderAmap   = "amap"
	ProviderGoogle = "google"
)

var (
	ErrPlaceUpstreamDown = errors.New("place search service temporarily unavailable")
	ErrInvalidCoordinate = errors.New("coordinates out of valid range")
	ErrInvalidProvider   = errors.New("invalid place provider")
	ErrEmptyQuery        = errors.New("search query is required")
)

type Candidate struct {
	Name     string  `json:"name"`
	Address  string  `json:"address"`
	Lat      float64 `json:"lat"`
	Lng      float64 `json:"lng"`
	PlaceID  string  `json:"place_id"`
	Timezone string  `json:"timezone"`
}

type SearchResult struct {
	ProviderUsed string      `json:"provider_used"`
	Candidates   []Candidate `json:"candidates"`
}

type ReverseResult struct {
	Name     string  `json:"name"`
	Address  string  `json:"address"`
	Lat      float64 `json:"lat"`
	Lng      float64 `json:"lng"`
	Provider string  `json:"provider"`
	PlaceID  string  `json:"place_id"`
	Timezone string  `json:"timezone"`
}

type ProviderClient interface {
	Name() string
	Configured() bool
	Search(ctx context.Context, query string, biasLat, biasLng *float64) ([]Candidate, error)
	Reverse(ctx context.Context, lat, lng float64) (ReverseResult, error)
}

type TimezoneResolver interface {
	ResolveTimezone(lat, lng float64) string
}

type CacheRepository interface {
	Get(ctx context.Context, key string, now time.Time) ([]byte, bool, error)
	Set(ctx context.Context, key string, payload []byte, expiresAt time.Time) error
	PurgeExpiredBatch(ctx context.Context, now time.Time, limit int) (int64, error)
}

func ValidateCoords(lat, lng float64) error {
	if math.IsNaN(lat) || math.IsInf(lat, 0) || math.IsNaN(lng) || math.IsInf(lng, 0) {
		return ErrInvalidCoordinate
	}
	if lat < -90 || lat > 90 || lng < -180 || lng > 180 {
		return ErrInvalidCoordinate
	}
	return nil
}

func IsInMainlandChina(lat, lng float64) bool {
	if lng < 73.5 || lng > 135.1 || lat < 18.1 || lat > 53.6 {
		return false
	}
	// Exclude Taiwan
	if lat >= 21.8 && lat <= 25.4 && lng >= 119.3 && lng <= 122.2 {
		return false
	}
	// Exclude Hong Kong & Macau
	if lat >= 22.1 && lat <= 22.56 && lng >= 113.5 && lng <= 114.5 {
		return false
	}
	return true
}
