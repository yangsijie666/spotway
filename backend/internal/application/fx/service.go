package fx

import (
	"context"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/fx"
)

const (
	memCacheTTL  = 1 * time.Hour
	staleSyncAge = 24 * time.Hour
)

type Service struct {
	repo     domain.Repository
	provider domain.ProviderClient
	now      func() time.Time

	mu          sync.RWMutex
	cachedRates map[string]float64
	cachedAt    time.Time
	syncing     atomic.Bool
}

func NewService(repo domain.Repository, provider domain.ProviderClient) *Service {
	return &Service{
		repo:     repo,
		provider: provider,
		now:      func() time.Time { return time.Now().UTC() },
	}
}

func (s *Service) currentTime() time.Time {
	s.mu.RLock()
	fn := s.now
	s.mu.RUnlock()
	return fn()
}

func (s *Service) GetLatestRates(ctx context.Context) map[string]float64 {
	now := s.currentTime()

	s.mu.RLock()
	if len(s.cachedRates) == len(domain.SupportedCurrencies) && now.Sub(s.cachedAt) < memCacheTTL {
		out := cloneRates(s.cachedRates)
		s.mu.RUnlock()
		return out
	}
	s.mu.RUnlock()

	merged := domain.CloneStaticFallback()
	var snapshotTime time.Time
	if s.repo != nil {
		if dbRates, upd, err := s.repo.LoadSnapshot(ctx); err == nil {
			for _, cur := range domain.SupportedCurrencies {
				if r, ok := dbRates[cur]; ok && r > 0 {
					merged[cur] = r
				}
			}
			snapshotTime = upd
		} else {
			slog.Warn("load fx snapshot failed, using fallback", "error", err)
		}
	}

	s.mu.Lock()
	s.cachedRates = cloneRates(merged)
	s.cachedAt = now
	s.mu.Unlock()

	if snapshotTime.IsZero() || now.Sub(snapshotTime) > staleSyncAge {
		s.triggerAsyncSync()
	}

	return merged
}

func (s *Service) SyncDailyRates(ctx context.Context) error {
	if s.provider == nil {
		return nil
	}
	rates, err := s.provider.FetchLatestCNYRates(ctx)
	if err != nil {
		return err
	}
	merged := domain.CloneStaticFallback()
	for _, cur := range domain.SupportedCurrencies {
		if r, ok := rates[cur]; ok && r > 0 {
			merged[cur] = r
		}
	}
	now := s.currentTime()
	if s.repo != nil {
		if _, err := s.repo.UpsertSnapshotWithXactLock(ctx, merged, "frankfurter", now); err != nil {
			return err
		}
	}
	s.mu.Lock()
	s.cachedRates = cloneRates(merged)
	s.cachedAt = now
	s.mu.Unlock()
	return nil
}

func (s *Service) triggerAsyncSync() {
	if s.provider == nil || !s.syncing.CompareAndSwap(false, true) {
		return
	}
	go func() {
		defer s.syncing.Store(false)
		syncCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if err := s.SyncDailyRates(syncCtx); err != nil {
			slog.Warn("background fx sync failed", "error", err)
		}
	}()
}

func cloneRates(in map[string]float64) map[string]float64 {
	out := make(map[string]float64, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}
