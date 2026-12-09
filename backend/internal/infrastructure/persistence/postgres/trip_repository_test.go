package postgres

import (
	"context"
	"errors"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	domainAuth "github.com/yangsijie666/spotway/backend/internal/domain/auth"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/trip"
)

func TestBuildPartialItemUpdateSQL_OmitsContentBlocksWhenUnset(t *testing.T) {
	now := time.Now().UTC()
	it, err := domain.NewTripItem(domain.CreateItemParams{
		TripID:   uuid.New(),
		Category: domain.CategoryFood,
		Name:     "Ramen",
	}, nil, now)
	if err != nil {
		t.Fatalf("NewTripItem: %v", err)
	}
	patch := domain.ItemPatch{Name: domain.Set("Ramen Updated")}
	if err := it.ApplyPatch(patch, nil, now.Add(time.Minute)); err != nil {
		t.Fatalf("ApplyPatch: %v", err)
	}

	sql, args, err := buildPartialItemUpdateSQL(it, patch, 1)
	if err != nil {
		t.Fatalf("buildPartialItemUpdateSQL: %v", err)
	}
	if strings.Contains(sql, "content_blocks") {
		t.Fatalf("SQL must NOT rewrite content_blocks TOAST column when omitted: %s", sql)
	}
	if !strings.Contains(sql, "name = $1") || !strings.Contains(sql, "version = version + 1") || !strings.Contains(sql, "AND version = $") {
		t.Fatalf("unexpected partial SQL: %s (args=%d)", sql, len(args))
	}
}

func TestTripRepository_ConcurrentDayDeleteSerializesViaParentLock(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:5432/spotway?sslmode=disable"
	}
	ctx := context.Background()
	pool, err := NewPool(ctx, dsn, 8)
	if err != nil {
		t.Skipf("postgres unavailable: %v", err)
	}
	defer pool.Close()

	authRepo := NewAuthRepository(pool)
	tripRepo := NewTripRepository(pool)
	now := time.Now().UTC().Truncate(time.Microsecond)
	uniq := uuid.NewString()[:8]
	email, _ := domainAuth.NewEmail("conc-" + uniq + "@spotway.app")

	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE email = $1`, email.String())
	})

	user, err := authRepo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domainAuth.OAuthIdentityProfile{
		Provider:       domainAuth.ProviderGitHub,
		ProviderUserID: "conc-" + uniq,
		ProviderLogin:  "conc-" + uniq,
		DisplayName:    "Conc",
		VerifiedEmail:  email,
	}, now)
	if err != nil {
		t.Fatalf("create user with default trip: %v", err)
	}

	// Expand trip from 1 day to 2 days
	tr, _, err := tripRepo.UpdateTripWithDayChanges(ctx, user.ID(), 1, domain.TripPatch{DaysCount: domain.Set(2)}, now)
	if err != nil {
		t.Fatalf("expand to 2 days: %v", err)
	}
	if len(tr.Days()) != 2 {
		t.Fatalf("expected 2 days, got %d", len(tr.Days()))
	}
	d1, d2 := tr.Days()[0].ID(), tr.Days()[1].ID()

	// Concurrently attempt to delete both day 1 and day 2
	startCh := make(chan struct{})
	errs := make([]error, 2)
	var wg sync.WaitGroup
	wg.Add(2)
	for i, target := range []uuid.UUID{d1, d2} {
		go func(idx int, dayID uuid.UUID) {
			defer wg.Done()
			<-startCh
			_, _, errs[idx] = tripRepo.DeleteDayAndAdjustItems(ctx, user.ID(), dayID, time.Now().UTC())
		}(i, target)
	}
	close(startCh)
	wg.Wait()

	var succeeded, lastDayErr int
	for _, e := range errs {
		if e == nil {
			succeeded++
		} else if errors.Is(e, domain.ErrMinDaysRequired) {
			lastDayErr++
		} else {
			t.Fatalf("unexpected concurrent delete error: %v", e)
		}
	}
	if succeeded != 1 || lastDayErr != 1 {
		t.Fatalf("expected exactly 1 success and 1 ErrMinDaysRequired, got succeeded=%d lastDayErr=%d errs=%v", succeeded, lastDayErr, errs)
	}

	agg, err := tripRepo.LoadTripAggregateReadOnly(ctx, user.ID())
	if err != nil {
		t.Fatalf("reload trip: %v", err)
	}
	if len(agg.Trip.Days()) != 1 || agg.Trip.Days()[0].DayNumber() != 1 {
		t.Fatalf("expected exactly 1 remaining day numbered 1, got %d days", len(agg.Trip.Days()))
	}
}
