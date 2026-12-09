package postgres

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

func openInviteTestPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:5432/spotway?sslmode=disable"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	pool, err := NewPool(ctx, dsn, 10)
	if err != nil {
		t.Skipf("postgres unavailable at %s: %v", dsn, err)
	}
	t.Cleanup(func() {
		pool.Close()
	})
	return pool
}

func seedWaitlistedUser(t *testing.T, ctx context.Context, pool *pgxpool.Pool, repo *AuthRepository, prefix string) *domain.User {
	t.Helper()
	uniq := uuid.NewString()[:8]
	email, err := domain.NewEmail(fmt.Sprintf("%s-%s@spotway.app", prefix, uniq))
	if err != nil {
		t.Fatalf("NewEmail: %v", err)
	}
	u, err := repo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domain.OAuthIdentityProfile{
		Provider:       domain.ProviderGitHub,
		ProviderUserID: fmt.Sprintf("gh-%s-%s", prefix, uniq),
		ProviderLogin:  prefix + "-" + uniq,
		DisplayName:    "Traveler " + uniq,
		VerifiedEmail:  email,
		AvatarURL:      "",
	}, time.Now().UTC())
	if err != nil {
		t.Fatalf("seedWaitlistedUser: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, u.ID())
	})
	return u
}

func seedRawInviteCode(t *testing.T, ctx context.Context, pool *pgxpool.Pool, code string, maxUses int, usedCount int, expiresAt, revokedAt *time.Time, note string) uuid.UUID {
	t.Helper()
	id, err := uuid.NewV7()
	if err != nil {
		id = uuid.New()
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO invite_codes (id, code, max_uses, used_count, expires_at, revoked_at, note)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
	`, id, code, maxUses, usedCount, expiresAt, revokedAt, note); err != nil {
		t.Fatalf("seedRawInviteCode %s: %v", code, err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM invite_redemptions WHERE invite_code_id = $1`, id)
		_, _ = pool.Exec(context.Background(), `DELETE FROM invite_codes WHERE id = $1`, id)
	})
	return id
}

func TestAuthRepository_RedeemInviteCode_BasicErrorsAndIdempotency(t *testing.T) {
	pool := openInviteTestPool(t)
	ctx := context.Background()
	repo := NewAuthRepository(pool)

	user := seedWaitlistedUser(t, ctx, pool, repo, "basic")
	uniq := strings.ToUpper(uuid.NewString()[:6])
	now := time.Now().UTC()
	past := now.Add(-time.Hour)
	future := now.Add(24 * time.Hour)

	// 1. Not found -> ErrInviteCodeNotFound
	if err := repo.RedeemInviteCode(ctx, user.ID(), "SPOT-NOPE-"+uniq); !errors.Is(err, domain.ErrInviteCodeNotFound) {
		t.Fatalf("expected ErrInviteCodeNotFound, got %v", err)
	}

	// 2. Expired / Revoked / Exhausted -> ErrInviteCodeUnavailable
	expCode := "SPOT-EXP-" + uniq
	revCode := "SPOT-REV-" + uniq
	fullCode := "SPOT-FUL-" + uniq
	seedRawInviteCode(t, ctx, pool, expCode, 1, 0, &past, nil, "")
	seedRawInviteCode(t, ctx, pool, revCode, 1, 0, &future, &past, "")
	seedRawInviteCode(t, ctx, pool, fullCode, 1, 1, &future, nil, "")

	for _, c := range []string{expCode, revCode, fullCode} {
		if err := repo.RedeemInviteCode(ctx, user.ID(), c); !errors.Is(err, domain.ErrInviteCodeUnavailable) {
			t.Fatalf("expected ErrInviteCodeUnavailable for %s, got %v", c, err)
		}
	}

	// 3. Valid code succeeds, activates user, records redemption, increments used_count
	validCode := "SPOT-OK1-" + uniq
	validID := seedRawInviteCode(t, ctx, pool, validCode, 2, 0, &future, nil, "batch-basic")
	if err := repo.RedeemInviteCode(ctx, user.ID(), validCode); err != nil {
		t.Fatalf("expected valid redeem to succeed, got %v", err)
	}

	reloaded, err := repo.FindUserByID(ctx, user.ID())
	if err != nil {
		t.Fatalf("FindUserByID after redeem: %v", err)
	}
	if !reloaded.IsActive() || reloaded.AccessStatus() != domain.AccessStatusActive {
		t.Fatalf("expected user active after redeem, got status=%q", reloaded.AccessStatus())
	}

	var usedCount int
	if err := pool.QueryRow(ctx, `SELECT used_count FROM invite_codes WHERE id = $1`, validID).Scan(&usedCount); err != nil {
		t.Fatalf("query used_count: %v", err)
	}
	if usedCount != 1 {
		t.Fatalf("expected used_count=1, got %d", usedCount)
	}

	// 4. Already-active user redeeming a SECOND valid code is idempotent with ZERO quota deduction
	secondCode := "SPOT-OK2-" + uniq
	secondID := seedRawInviteCode(t, ctx, pool, secondCode, 1, 0, &future, nil, "unused")
	if err := repo.RedeemInviteCode(ctx, user.ID(), secondCode); err != nil {
		t.Fatalf("expected already-active redeem to return nil idempotently, got %v", err)
	}
	var secondUsed int
	if err := pool.QueryRow(ctx, `SELECT used_count FROM invite_codes WHERE id = $1`, secondID).Scan(&secondUsed); err != nil {
		t.Fatalf("query second code used_count: %v", err)
	}
	if secondUsed != 0 {
		t.Fatalf("expected already-active user to deduct 0 quota from second code, got %d", secondUsed)
	}
}

func TestAuthRepository_RedeemInviteCode_ConcurrentFiveUsersOneCode(t *testing.T) {
	pool := openInviteTestPool(t)
	ctx := context.Background()
	repo := NewAuthRepository(pool)

	const racers = 5
	users := make([]*domain.User, racers)
	for i := range racers {
		users[i] = seedWaitlistedUser(t, ctx, pool, repo, fmt.Sprintf("race%d", i))
	}

	code := "SPOT-R1-" + strings.ToUpper(uuid.NewString()[:6])
	codeID := seedRawInviteCode(t, ctx, pool, code, 1, 0, nil, nil, "single-seat")

	start := make(chan struct{})
	errs := make([]error, racers)
	var wg sync.WaitGroup
	for i := range racers {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-start
			errs[idx] = repo.RedeemInviteCode(ctx, users[idx].ID(), code)
		}(i)
	}
	close(start)
	wg.Wait()

	var okCount, unavailCount int
	for i, err := range errs {
		switch {
		case err == nil:
			okCount++
		case errors.Is(err, domain.ErrInviteCodeUnavailable):
			unavailCount++
		default:
			t.Fatalf("racer %d got unexpected error (deadlock/500?): %v", i, err)
		}
	}
	if okCount != 1 || unavailCount != racers-1 {
		t.Fatalf("expected strictly 1 success and %d ErrInviteCodeUnavailable, got ok=%d unavail=%d", racers-1, okCount, unavailCount)
	}

	var usedCount, redemptions int
	if err := pool.QueryRow(ctx, `SELECT used_count FROM invite_codes WHERE id = $1`, codeID).Scan(&usedCount); err != nil {
		t.Fatalf("query used_count: %v", err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM invite_redemptions WHERE invite_code_id = $1`, codeID).Scan(&redemptions); err != nil {
		t.Fatalf("query redemptions: %v", err)
	}
	if usedCount != 1 || redemptions != 1 {
		t.Fatalf("expected used_count=1 and redemptions=1, got used_count=%d redemptions=%d", usedCount, redemptions)
	}
}

func TestAuthRepository_RedeemInviteCode_SameUserConcurrentDoubleSubmit(t *testing.T) {
	pool := openInviteTestPool(t)
	ctx := context.Background()
	repo := NewAuthRepository(pool)

	user := seedWaitlistedUser(t, ctx, pool, repo, "double")
	code := "SPOT-DBL-" + strings.ToUpper(uuid.NewString()[:6])
	codeID := seedRawInviteCode(t, ctx, pool, code, 5, 0, nil, nil, "multi-seat")

	start := make(chan struct{})
	errs := make([]error, 2)
	var wg sync.WaitGroup
	for i := range 2 {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-start
			errs[idx] = repo.RedeemInviteCode(ctx, user.ID(), code)
		}(i)
	}
	close(start)
	wg.Wait()

	for i, err := range errs {
		if err != nil {
			t.Fatalf("concurrent submit %d expected nil (idempotent), got %v", i, err)
		}
	}

	var usedCount, redemptions int
	if err := pool.QueryRow(ctx, `SELECT used_count FROM invite_codes WHERE id = $1`, codeID).Scan(&usedCount); err != nil {
		t.Fatalf("query used_count: %v", err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM invite_redemptions WHERE user_id = $1`, user.ID()).Scan(&redemptions); err != nil {
		t.Fatalf("query redemptions: %v", err)
	}
	if usedCount != 1 || redemptions != 1 {
		t.Fatalf("expected strictly 1 quota consumed and 1 redemption row, got used_count=%d redemptions=%d", usedCount, redemptions)
	}
}

func TestInviteAdminRepository_CreateBatchListLateralAndRevoke(t *testing.T) {
	pool := openInviteTestPool(t)
	ctx := context.Background()
	authRepo := NewAuthRepository(pool)
	adminRepo := NewInviteAdminRepository(pool)

	uniq := strings.ToUpper(uuid.NewString()[:6])
	now := time.Now().UTC().Truncate(time.Microsecond)
	future := now.Add(48 * time.Hour)
	past := now.Add(-2 * time.Hour)

	cActive, _ := domain.NewInviteCode("SPOT-ADM1-"+uniq, 10, &future, "multi-use", now)
	cNoExp, _ := domain.NewInviteCode("SPOT-ADM2-"+uniq, 1, nil, "no-expiry", now.Add(time.Millisecond))
	cExpired, _ := domain.NewInviteCode("SPOT-ADM3-"+uniq, 1, &past, "expired-one", now.Add(2*time.Millisecond))

	t.Cleanup(func() {
		for _, id := range []uuid.UUID{cActive.ID(), cNoExp.ID(), cExpired.ID()} {
			_, _ = pool.Exec(context.Background(), `DELETE FROM invite_redemptions WHERE invite_code_id = $1`, id)
			_, _ = pool.Exec(context.Background(), `DELETE FROM invite_codes WHERE id = $1`, id)
		}
	})

	// 1. Batch unnest insert succeeds with mix of nil and non-nil expires_at
	if err := adminRepo.CreateInviteCodes(ctx, []*domain.InviteCode{cActive, cNoExp, cExpired}); err != nil {
		t.Fatalf("CreateInviteCodes batch failed: %v", err)
	}

	// 2. Duplicate code -> ErrInviteCodeConflict
	dup, _ := domain.NewInviteCode(cActive.Code(), 1, nil, "dup", now)
	if err := adminRepo.CreateInviteCodes(ctx, []*domain.InviteCode{dup}); !errors.Is(err, domain.ErrInviteCodeConflict) {
		t.Fatalf("expected ErrInviteCodeConflict on duplicate code, got %v", err)
	}

	// 3. Redeem cActive with 4 users sequentially so LATERAL LIMIT 3 keeps only the 3 newest emails
	redeemers := make([]*domain.User, 4)
	for i := range 4 {
		redeemers[i] = seedWaitlistedUser(t, ctx, pool, authRepo, fmt.Sprintf("lat%d", i))
		if err := authRepo.RedeemInviteCode(ctx, redeemers[i].ID(), cActive.Code()); err != nil {
			t.Fatalf("redeem user %d failed: %v", i, err)
		}
		time.Sleep(15 * time.Millisecond)
	}

	// Exhaust cNoExp
	exhaustUser := seedWaitlistedUser(t, ctx, pool, authRepo, "exh")
	if err := authRepo.RedeemInviteCode(ctx, exhaustUser.ID(), cNoExp.Code()); err != nil {
		t.Fatalf("redeem exhaustUser failed: %v", err)
	}

	// 4. List active codes: cActive should appear with strictly 3 most recent redeemer emails (newest first)
	activeList, err := adminRepo.ListInviteCodes(ctx, domain.InviteCodeListFilter{Status: "active", Limit: 50})
	if err != nil {
		t.Fatalf("ListInviteCodes active failed: %v", err)
	}
	var foundActive *domain.InviteCodeSummary
	for i := range activeList {
		if activeList[i].Code.Code() == cActive.Code() {
			foundActive = &activeList[i]
			break
		}
	}
	if foundActive == nil {
		t.Fatalf("expected %s in active list", cActive.Code())
	}
	if foundActive.Code.UsedCount() != 4 {
		t.Fatalf("expected used_count=4, got %d", foundActive.Code.UsedCount())
	}
	if len(foundActive.RecentRedeemers) != 3 {
		t.Fatalf("expected LATERAL LIMIT 3 redeemers, got %d: %v", len(foundActive.RecentRedeemers), foundActive.RecentRedeemers)
	}
	wantTop3 := []string{
		redeemers[3].Email().String(),
		redeemers[2].Email().String(),
		redeemers[1].Email().String(),
	}
	for i := range 3 {
		if foundActive.RecentRedeemers[i] != wantTop3[i] {
			t.Fatalf("recent redeemer[%d] = %q, want %q (all=%v)", i, foundActive.RecentRedeemers[i], wantTop3[i], foundActive.RecentRedeemers)
		}
	}

	// 5. Verify SQL status filter for exhausted and expired
	exhaustedList, err := adminRepo.ListInviteCodes(ctx, domain.InviteCodeListFilter{Status: "exhausted", Limit: 50})
	if err != nil {
		t.Fatalf("ListInviteCodes exhausted failed: %v", err)
	}
	hasExhausted := false
	for _, s := range exhaustedList {
		if s.Code.Code() == cNoExp.Code() {
			hasExhausted = true
		}
		if s.Code.Code() == cActive.Code() || s.Code.Code() == cExpired.Code() {
			t.Fatalf("unexpected code %s in exhausted list", s.Code.Code())
		}
	}
	if !hasExhausted {
		t.Fatalf("expected %s in exhausted list", cNoExp.Code())
	}

	expiredList, err := adminRepo.ListInviteCodes(ctx, domain.InviteCodeListFilter{Status: "expired", Limit: 50})
	if err != nil {
		t.Fatalf("ListInviteCodes expired failed: %v", err)
	}
	hasExpired := false
	for _, s := range expiredList {
		if s.Code.Code() == cExpired.Code() {
			hasExpired = true
		}
	}
	if !hasExpired {
		t.Fatalf("expected %s in expired list", cExpired.Code())
	}

	// 6. Revoke cActive -> status becomes revoked, future user blocked, already-active users remain active!
	revokedCode, err := adminRepo.RevokeInviteCode(ctx, cActive.Code())
	if err != nil {
		t.Fatalf("RevokeInviteCode failed: %v", err)
	}
	if revokedCode.RevokedAt() == nil || revokedCode.StatusAt(time.Now().UTC()) != domain.InviteCodeStatusRevoked {
		t.Fatalf("expected revoked status after RevokeInviteCode, got %v", revokedCode.RevokedAt())
	}
	// Already activated user MUST remain active
	stillActive, err := authRepo.FindUserByID(ctx, redeemers[0].ID())
	if err != nil || !stillActive.IsActive() {
		t.Fatalf("revoking invite code must NOT deactivate already-active user: user=%v err=%v", stillActive, err)
	}
	// Revoking non-existent code -> ErrInviteCodeNotFound
	if _, err := adminRepo.RevokeInviteCode(ctx, "SPOT-MISSING-"+uniq); !errors.Is(err, domain.ErrInviteCodeNotFound) {
		t.Fatalf("expected ErrInviteCodeNotFound, got %v", err)
	}
}
