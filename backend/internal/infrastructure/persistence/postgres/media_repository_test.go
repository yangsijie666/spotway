package postgres

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	domainAuth "github.com/yangsijie666/spotway/backend/internal/domain/auth"
	domainMedia "github.com/yangsijie666/spotway/backend/internal/domain/media"
)

func TestMediaRepository_ReuseRefreshesPendingCreatedAtAndPurgeProtectsAttached(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:5432/spotway?sslmode=disable"
	}
	ctx := context.Background()
	pool, err := NewPool(ctx, dsn, 5)
	if err != nil {
		t.Skipf("postgres unavailable: %v", err)
	}
	defer pool.Close()

	authRepo := NewAuthRepository(pool)
	mediaRepo := NewMediaRepository(pool)
	now := time.Now().UTC().Truncate(time.Microsecond)
	uniq := uuid.NewString()[:8]
	email, _ := domainAuth.NewEmail("media-" + uniq + "@spotway.app")

	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE email = $1`, email.String())
	})

	user, err := authRepo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domainAuth.OAuthIdentityProfile{
		Provider:       domainAuth.ProviderGitHub,
		ProviderUserID: "media-" + uniq,
		ProviderLogin:  "media-" + uniq,
		DisplayName:    "MediaUser",
		VerifiedEmail:  email,
	}, now)
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	tripID, err := mediaRepo.FindTripIDByOwner(ctx, user.ID())
	if err != nil {
		t.Fatalf("FindTripIDByOwner: %v", err)
	}

	oldTime := now.Add(-48 * time.Hour)
	shaReused := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	shaAttached := "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	shaStale := "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

	// 1. Insert three 48h-old pending assets
	aReused, _ := domainMedia.NewPendingAsset(uuid.New(), tripID, user.ID(), tripID.String()+"/reused.png", "image/png", 128, shaReused, oldTime)
	aAttached, _ := domainMedia.NewPendingAsset(uuid.New(), tripID, user.ID(), tripID.String()+"/attached.png", "image/png", 128, shaAttached, oldTime)
	aStale, _ := domainMedia.NewPendingAsset(uuid.New(), tripID, user.ID(), tripID.String()+"/stale.png", "image/png", 128, shaStale, oldTime)

	pReused, reusedFlag, err := mediaRepo.CreateOrReuseBySHA256(ctx, aReused)
	if err != nil || reusedFlag {
		t.Fatalf("insert aReused: reused=%v err=%v", reusedFlag, err)
	}
	pAttached, _, err := mediaRepo.CreateOrReuseBySHA256(ctx, aAttached)
	if err != nil {
		t.Fatalf("insert aAttached: %v", err)
	}
	pStale, _, err := mediaRepo.CreateOrReuseBySHA256(ctx, aStale)
	if err != nil {
		t.Fatalf("insert aStale: %v", err)
	}

	// 2. Re-upload same content as aReused at `now`: must reuse ID AND refresh created_at
	aReusedFresh, _ := domainMedia.NewPendingAsset(uuid.New(), tripID, user.ID(), tripID.String()+"/reused-2.png", "image/png", 128, shaReused, now)
	gotReused, wasReused, err := mediaRepo.CreateOrReuseBySHA256(ctx, aReusedFresh)
	if err != nil || !wasReused || gotReused.ID() != pReused.ID() {
		t.Fatalf("expected reuse of %s, got id=%v reused=%v err=%v", pReused.ID(), gotReused, wasReused, err)
	}
	if !gotReused.CreatedAt().After(oldTime.Add(24 * time.Hour)) {
		t.Fatalf("expected pending reuse to refresh created_at to ~%v, got %v", now, gotReused.CreatedAt())
	}

	// 3. Attach aAttached
	if err := mediaRepo.MarkAttachedByIDs(ctx, tripID, []uuid.UUID{pAttached.ID()}); err != nil {
		t.Fatalf("MarkAttachedByIDs: %v", err)
	}

	// 4. Atomic DeletePendingOrphansBefore(now - 24h) must delete ONLY aStale (not refreshed aReused, not attached aAttached)
	deleted, err := mediaRepo.DeletePendingOrphansBefore(ctx, now.Add(-24*time.Hour), 100)
	if err != nil {
		t.Fatalf("DeletePendingOrphansBefore: %v", err)
	}
	foundStale := false
	for _, d := range deleted {
		if d.ID() == pReused.ID() {
			t.Fatalf("refreshed pending asset %s must NOT be purged", pReused.ID())
		}
		if d.ID() == pAttached.ID() {
			t.Fatalf("attached asset %s must NOT be purged", pAttached.ID())
		}
		if d.ID() == pStale.ID() {
			foundStale = true
		}
	}
	if !foundStale {
		t.Fatalf("expected stale pending orphan %s to be deleted", pStale.ID())
	}

	// 5. Even DeleteByIDsBatch must NOT delete attached rows
	affected, err := mediaRepo.DeleteByIDsBatch(ctx, []uuid.UUID{pAttached.ID()})
	if err != nil {
		t.Fatalf("DeleteByIDsBatch: %v", err)
	}
	if affected != 0 {
		t.Fatalf("expected DeleteByIDsBatch to protect attached row, deleted=%d", affected)
	}
}
