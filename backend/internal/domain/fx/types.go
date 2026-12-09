package fx

import (
	"context"
	"time"
)

var SupportedCurrencies = []string{"CNY", "JPY", "USD", "EUR", "HKD", "THB", "KRW"}

// StaticFallbackRatesToCNY provides built-in reference mid-market rates (1 unit -> CNY) when DB & upstream are unavailable.
var StaticFallbackRatesToCNY = map[string]float64{
	"CNY": 1.0,
	"JPY": 0.0475,
	"USD": 7.22,
	"EUR": 7.82,
	"HKD": 0.928,
	"THB": 0.212,
	"KRW": 0.0052,
}

func CloneStaticFallback() map[string]float64 {
	out := make(map[string]float64, len(StaticFallbackRatesToCNY))
	for k, v := range StaticFallbackRatesToCNY {
		out[k] = v
	}
	return out
}

type ProviderClient interface {
	FetchLatestCNYRates(ctx context.Context) (map[string]float64, error)
}

type Repository interface {
	UpsertSnapshotWithXactLock(ctx context.Context, rates map[string]float64, source string, now time.Time) (bool, error)
	LoadSnapshot(ctx context.Context) (map[string]float64, time.Time, error)
}
