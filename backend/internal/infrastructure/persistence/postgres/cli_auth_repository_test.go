package postgres

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

func sha256Hex(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func seedActiveUserForCLI(t *testing.T, ctx context.Context, pool *pgxpool.Pool, prefix string) *domain.User {
	t.Helper()
	authRepo := NewAuthRepository(pool)
	u := seedWaitlistedUser(t, ctx, pool, authRepo, prefix)
	now := time.Now().UTC()
	if _, err := pool.Exec(ctx, `UPDATE users SET activated_at = $2 WHERE id = $1`, u.ID(), now); err != nil {
		t.Fatalf("activate user: %v", err)
	}
	u.Activate(now)
	return u
}

func TestCLIAuthRepository_CreateFindApproveConcurrentAndDeny(t *testing.T) {
	pool := openInviteTestPool(t)
	ctx := context.Background()
	repo := NewCLIAuthRepository(pool)
	user := seedActiveUserForCLI(t, ctx, pool, "cli-app")

	now := time.Now().UTC().Truncate(time.Microsecond)
	reqHash := sha256Hex("req-" + uuid.NewString())
	req, err := domain.NewCLIAuthRequest(
		reqHash,
		"K7M2-P9QX",
		"MacBook-Pro.local",
		"http://127.0.0.1:54321/callback",
		"q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM",
		"E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
		now,
	)
	if err != nil {
		t.Fatalf("NewCLIAuthRequest: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM cli_auth_requests WHERE id = $1`, req.ID())
	})

	if err := repo.CreateCLIAuthRequest(ctx, req); err != nil {
		t.Fatalf("CreateCLIAuthRequest: %v", err)
	}

	found, err := repo.FindCLIAuthRequestByTokenHash(ctx, reqHash)
	if err != nil || found.ID() != req.ID() || found.UserCode() != "K7M2-P9QX" {
		t.Fatalf("FindCLIAuthRequestByTokenHash = (%v, %v)", found, err)
	}

	// Concurrent Approve: exactly 1 winner, all others ErrCLIAuthRequestAlreadyHandled
	const workers = 8
	var wg sync.WaitGroup
	var mu sync.Mutex
	winners := 0
	alreadyHandled := 0
	otherErrs := make([]error, 0)

	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			codeHash := sha256Hex(fmt.Sprintf("code-%d-%s", idx, uuid.NewString()))
			target, err := repo.ApproveCLIAuthRequest(ctx, reqHash, user.ID(), codeHash, now.Add(2*time.Minute), now.Add(time.Second))
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				if target.CallbackURL == "http://127.0.0.1:54321/callback" && target.State == "q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM" {
					winners++
				} else {
					otherErrs = append(otherErrs, fmt.Errorf("bad target: %+v", target))
				}
			} else if errors.Is(err, domain.ErrCLIAuthRequestAlreadyHandled) {
				alreadyHandled++
			} else {
				otherErrs = append(otherErrs, err)
			}
		}(i)
	}
	wg.Wait()

	if winners != 1 || alreadyHandled != workers-1 || len(otherErrs) > 0 {
		t.Fatalf("concurrent Approve: winners=%d alreadyHandled=%d otherErrs=%v", winners, alreadyHandled, otherErrs)
	}

	// Deny on approved request must return ErrCLIAuthRequestAlreadyHandled
	if err := repo.DenyCLIAuthRequest(ctx, reqHash, user.ID(), now.Add(2*time.Second)); !errors.Is(err, domain.ErrCLIAuthRequestAlreadyHandled) {
		t.Fatalf("Deny on approved err = %v, want ErrCLIAuthRequestAlreadyHandled", err)
	}

	// Deny on pending -> succeeds, repeat Deny -> idempotent nil
	req2Hash := sha256Hex("req2-" + uuid.NewString())
	req2, _ := domain.NewCLIAuthRequest(req2Hash, "M8N3-Q2RT", "Linux", "http://[::1]:54322/callback", "a1b2c3d4e5f6g7h8i9j0", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", now)
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM cli_auth_requests WHERE id = $1`, req2.ID())
	})
	if err := repo.CreateCLIAuthRequest(ctx, req2); err != nil {
		t.Fatalf("CreateCLIAuthRequest req2: %v", err)
	}
	if err := repo.DenyCLIAuthRequest(ctx, req2Hash, user.ID(), now.Add(time.Second)); err != nil {
		t.Fatalf("Deny pending err = %v", err)
	}
	if err := repo.DenyCLIAuthRequest(ctx, req2Hash, user.ID(), now.Add(2*time.Second)); err != nil {
		t.Fatalf("Deny already-denied idempotent err = %v", err)
	}

	// Expired pending: Approve -> ErrCLIAuthRequestExpired; Deny -> idempotent nil (and leaves status='pending' with 0 write)
	req3Hash := sha256Hex("req3-" + uuid.NewString())
	req3, _ := domain.NewCLIAuthRequest(req3Hash, "P9Q4-R3ST", "ExpiredBox", "http://127.0.0.1:54323/callback", "a1b2c3d4e5f6g7h8i9j0", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", now.Add(-15*time.Minute))
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM cli_auth_requests WHERE id = $1`, req3.ID())
	})
	if err := repo.CreateCLIAuthRequest(ctx, req3); err != nil {
		t.Fatalf("CreateCLIAuthRequest req3: %v", err)
	}
	if _, err := repo.ApproveCLIAuthRequest(ctx, req3Hash, user.ID(), sha256Hex("c3"), now.Add(2*time.Minute), now); !errors.Is(err, domain.ErrCLIAuthRequestExpired) {
		t.Fatalf("Approve expired err = %v, want ErrCLIAuthRequestExpired", err)
	}
	if err := repo.DenyCLIAuthRequest(ctx, req3Hash, user.ID(), now); err != nil {
		t.Fatalf("Deny expired pending err = %v, want nil", err)
	}
	afterExpiredDeny, err := repo.FindCLIAuthRequestByTokenHash(ctx, req3Hash)
	if err != nil || afterExpiredDeny.PersistedStatus() != domain.CLIAuthRequestStatusPending {
		t.Fatalf("Deny on expired pending should not mutate row (zero write lock), got status=%v err=%v", afterExpiredDeny.PersistedStatus(), err)
	}
}

func TestCLIAuthRepository_ConsumeConcurrentAndEvictLRU21(t *testing.T) {
	pool := openInviteTestPool(t)
	ctx := context.Background()
	repo := NewCLIAuthRepository(pool)
	user := seedActiveUserForCLI(t, ctx, pool, "cli-exch")

	const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	now := time.Now().UTC().Truncate(time.Microsecond)

	// 1. Create and approve a request
	reqHash := sha256Hex("exch-req-" + uuid.NewString())
	req, _ := domain.NewCLIAuthRequest(reqHash, "K7M2-P9QX", "MacBook-Pro.local", "http://127.0.0.1:54321/callback", "q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM", challenge, now)
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM cli_auth_requests WHERE id = $1`, req.ID())
	})
	if err := repo.CreateCLIAuthRequest(ctx, req); err != nil {
		t.Fatalf("CreateCLIAuthRequest: %v", err)
	}
	codeHash := sha256Hex("exch-code-" + uuid.NewString())
	if _, err := repo.ApproveCLIAuthRequest(ctx, reqHash, user.ID(), codeHash, now.Add(2*time.Minute), now.Add(time.Second)); err != nil {
		t.Fatalf("ApproveCLIAuthRequest: %v", err)
	}

	// Wrong PKCE challenge fails in lock-free pre-check without consuming the request
	if _, _, err := repo.ConsumeAuthCodeAndCreateToken(ctx, domain.ConsumeCLIAuthCodeParams{
		RequestTokenHash:      reqHash,
		AuthCodeHash:          codeHash,
		ExpectedCodeChallenge: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
		NewTokenID:            uuid.New(),
		NewTokenHash:          sha256Hex("wrong-pkce-tok"),
		ExpiresAt:             now.Add(domain.CLITokenTTL),
		Now:                   now.Add(2 * time.Second),
	}); !errors.Is(err, domain.ErrCLIAuthGrantInvalid) {
		t.Fatalf("wrong PKCE err = %v, want ErrCLIAuthGrantInvalid", err)
	}

	// Concurrent ConsumeAuthCodeAndCreateToken: exactly 1 winner, rest ErrCLIAuthGrantInvalid
	const workers = 8
	var wg sync.WaitGroup
	var mu sync.Mutex
	winners := 0
	invalidCount := 0
	var winningTok *domain.CLIToken

	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			tok, u, err := repo.ConsumeAuthCodeAndCreateToken(ctx, domain.ConsumeCLIAuthCodeParams{
				RequestTokenHash:      reqHash,
				AuthCodeHash:          codeHash,
				ExpectedCodeChallenge: challenge,
				NewTokenID:            uuid.New(),
				NewTokenHash:          sha256Hex(fmt.Sprintf("tok-%d-%s", idx, uuid.NewString())),
				ExpiresAt:             now.Add(domain.CLITokenTTL),
				Now:                   now.Add(3 * time.Second),
			})
			mu.Lock()
			defer mu.Unlock()
			if err == nil && tok != nil && u != nil && u.ID() == user.ID() {
				winners++
				winningTok = tok
			} else if errors.Is(err, domain.ErrCLIAuthGrantInvalid) {
				invalidCount++
			} else {
				t.Errorf("unexpected error in concurrent consume: %v", err)
			}
		}(i)
	}
	wg.Wait()
	if winners != 1 || invalidCount != workers-1 || winningTok == nil {
		t.Fatalf("concurrent Consume: winners=%d invalid=%d", winners, invalidCount)
	}

	// 2. Issue 20 more tokens (total 21) with distinct last_used_at -> EvictExcessCLITokens evicts oldest #1
	oldestTokID := winningTok.ID()
	for i := 0; i < 20; i++ {
		rHash := sha256Hex(fmt.Sprintf("lru-req-%d-%s", i, uuid.NewString()))
		r, _ := domain.NewCLIAuthRequest(rHash, "K7M2-P9QX", fmt.Sprintf("Device-%02d", i+2), "http://127.0.0.1:54321/callback", "q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM", challenge, now)
		t.Cleanup(func() {
			_, _ = pool.Exec(context.Background(), `DELETE FROM cli_auth_requests WHERE id = $1`, r.ID())
		})
		if err := repo.CreateCLIAuthRequest(ctx, r); err != nil {
			t.Fatalf("create lru req %d: %v", i, err)
		}
		cHash := sha256Hex(fmt.Sprintf("lru-code-%d-%s", i, uuid.NewString()))
		ts := now.Add(time.Duration(i+10) * time.Second)
		if _, err := repo.ApproveCLIAuthRequest(ctx, rHash, user.ID(), cHash, ts.Add(2*time.Minute), ts); err != nil {
			t.Fatalf("approve lru req %d: %v", i, err)
		}
		if _, _, err := repo.ConsumeAuthCodeAndCreateToken(ctx, domain.ConsumeCLIAuthCodeParams{
			RequestTokenHash:      rHash,
			AuthCodeHash:          cHash,
			ExpectedCodeChallenge: challenge,
			NewTokenID:            uuid.New(),
			NewTokenHash:          sha256Hex(fmt.Sprintf("lru-tok-%d-%s", i, uuid.NewString())),
			ExpiresAt:             ts.Add(domain.CLITokenTTL),
			Now:                   ts,
		}); err != nil {
			t.Fatalf("consume lru req %d: %v", i, err)
		}
	}

	evicted, err := repo.EvictExcessCLITokens(ctx, user.ID(), domain.MaxActiveCLITokensPerUser, now.Add(time.Minute))
	if err != nil || evicted != 1 {
		t.Fatalf("EvictExcessCLITokens = (%d, %v), want (1, nil)", evicted, err)
	}
	var oldestRevokedAt *time.Time
	if err := pool.QueryRow(ctx, `SELECT revoked_at FROM cli_tokens WHERE id = $1`, oldestTokID).Scan(&oldestRevokedAt); err != nil {
		t.Fatalf("query oldest token revoked_at: %v", err)
	}
	if oldestRevokedAt == nil {
		t.Fatalf("expected least recently used token #1 to be revoked")
	}
	var activeCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM cli_tokens WHERE user_id = $1 AND revoked_at IS NULL`, user.ID()).Scan(&activeCount); err != nil || activeCount != 20 {
		t.Fatalf("expected 20 active cli_tokens after eviction, got %d (err=%v)", activeCount, err)
	}
}

func TestCLIAuthRepository_TouchConcurrentListRevokeAndPurge(t *testing.T) {
	pool := openInviteTestPool(t)
	ctx := context.Background()
	repo := NewCLIAuthRepository(pool)
	user1 := seedActiveUserForCLI(t, ctx, pool, "cli-tok1")
	user2 := seedActiveUserForCLI(t, ctx, pool, "cli-tok2")

	now := time.Now().UTC().Truncate(time.Microsecond)
	tokHash := sha256Hex("active-tok-" + uuid.NewString())
	tokID := uuid.New()
	initialExp := now.Add(domain.CLITokenTTL)
	if _, err := pool.Exec(ctx, `
		INSERT INTO cli_tokens (id, user_id, token_hash, device_name, last_used_at, expires_at, created_at)
		VALUES ($1, $2, $3, 'MacBook-Pro', $4, $5, $4)
	`, tokID, user1.ID(), tokHash, now.Add(-2*time.Hour), initialExp); err != nil {
		t.Fatalf("seed active cli_token: %v", err)
	}

	// FindActiveCLITokenByHash returns token & user
	foundTok, foundUser, err := repo.FindActiveCLITokenByHash(ctx, tokHash, now)
	if err != nil || foundTok.ID() != tokID || foundUser.ID() != user1.ID() {
		t.Fatalf("FindActiveCLITokenByHash = (%v, %v, %v)", foundTok, foundUser, err)
	}

	// 32 concurrent HOT-only TouchCLIToken calls (newExpiresAt == nil): zero lock timeouts, expires_at untouched
	var wg sync.WaitGroup
	errCh := make(chan error, 32)
	for i := 0; i < 32; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			if err := repo.TouchCLIToken(ctx, tokID, now.Add(time.Duration(idx)*time.Millisecond), nil); err != nil {
				errCh <- err
			}
		}(i)
	}
	wg.Wait()
	close(errCh)
	for e := range errCh {
		t.Fatalf("concurrent TouchCLIToken error: %v", e)
	}

	afterHotTok, _, err := repo.FindActiveCLITokenByHash(ctx, tokHash, now)
	if err != nil {
		t.Fatalf("FindActiveCLITokenByHash after HOT touch: %v", err)
	}
	if !afterHotTok.ExpiresAt().Equal(initialExp) {
		t.Fatalf("HOT touch must NOT modify expires_at: got %v want %v", afterHotTok.ExpiresAt(), initialExp)
	}
	if afterHotTok.LastUsedAt().Before(now) {
		t.Fatalf("expected last_used_at advanced >= %v, got %v", now, afterHotTok.LastUsedAt())
	}

	// Slide touch updates expires_at
	slideExp := now.Add(domain.CLITokenTTL + 10*24*time.Hour)
	if err := repo.TouchCLIToken(ctx, tokID, now.Add(time.Hour), &slideExp); err != nil {
		t.Fatalf("slide TouchCLIToken: %v", err)
	}
	afterSlideTok, _, err := repo.FindActiveCLITokenByHash(ctx, tokHash, now)
	if err != nil || !afterSlideTok.ExpiresAt().Equal(slideExp) {
		t.Fatalf("expected expires_at slid to %v, got %v (err=%v)", slideExp, afterSlideTok.ExpiresAt(), err)
	}

	// ListActiveCLITokensByUser returns DESC by created_at and respects limit
	tok2ID := uuid.New()
	if _, err := pool.Exec(ctx, `
		INSERT INTO cli_tokens (id, user_id, token_hash, device_name, last_used_at, expires_at, created_at)
		VALUES ($1, $2, $3, 'Newer-Laptop', $4, $5, $6)
	`, tok2ID, user1.ID(), sha256Hex("active-tok2-"+uuid.NewString()), now, initialExp, now.Add(time.Minute)); err != nil {
		t.Fatalf("seed second cli_token: %v", err)
	}
	sessions, err := repo.ListActiveCLITokensByUser(ctx, user1.ID(), now, 20)
	if err != nil || len(sessions) != 2 || sessions[0].ID() != tok2ID || sessions[1].ID() != tokID {
		t.Fatalf("ListActiveCLITokensByUser DESC order mismatch: len=%d err=%v", len(sessions), err)
	}

	// RevokeCLIToken: cross-user returns ErrCLISessionNotFound; owner succeeds & repeat is idempotent
	if err := repo.RevokeCLIToken(ctx, user2.ID(), tokID, now); !errors.Is(err, domain.ErrCLISessionNotFound) {
		t.Fatalf("cross-user RevokeCLIToken err = %v, want ErrCLISessionNotFound", err)
	}
	if err := repo.RevokeCLIToken(ctx, user1.ID(), tokID, now); err != nil {
		t.Fatalf("owner RevokeCLIToken err = %v", err)
	}
	if err := repo.RevokeCLIToken(ctx, user1.ID(), tokID, now.Add(time.Minute)); err != nil {
		t.Fatalf("idempotent repeat RevokeCLIToken err = %v", err)
	}
	if _, _, err := repo.FindActiveCLITokenByHash(ctx, tokHash, now); !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("revoked token should fail FindActiveCLITokenByHash, got %v", err)
	}

	// PurgeCLIAuthRequestsBatch: deletes expires_at <= cutoff, keeps newer
	oldReqID, keepReqID := uuid.New(), uuid.New()
	oldReq, _ := domain.NewCLIAuthRequest(sha256Hex("old-req-"+uuid.NewString()), "K7M2-P9QX", "Old", "http://127.0.0.1:54321/callback", "q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", now.Add(-3*time.Hour))
	keepReq, _ := domain.NewCLIAuthRequest(sha256Hex("keep-req-"+uuid.NewString()), "K7M2-P9QY", "Keep", "http://127.0.0.1:54321/callback", "q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", now.Add(-30*time.Minute))
	_ = oldReqID
	_ = keepReqID
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM cli_auth_requests WHERE id IN ($1, $2)`, oldReq.ID(), keepReq.ID())
	})
	_ = repo.CreateCLIAuthRequest(ctx, oldReq)
	_ = repo.CreateCLIAuthRequest(ctx, keepReq)

	// Hold advisory lock in another tx -> PurgeCLIAuthRequestsBatch returns 0 without blocking
	lockTx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatalf("begin lock tx: %v", err)
	}
	var gotLock bool
	if err := lockTx.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock($1)`, cliAuthRequestsPurgeLockKey).Scan(&gotLock); err != nil || !gotLock {
		t.Fatalf("acquire test advisory lock: got=%v err=%v", gotLock, err)
	}
	skipped, err := repo.PurgeCLIAuthRequestsBatch(ctx, now.Add(-time.Hour), 1000)
	if err != nil || skipped != 0 {
		t.Fatalf("expected 0 deleted while advisory lock held, got (%d, %v)", skipped, err)
	}
	_ = lockTx.Rollback(ctx)

	delReqs, err := repo.PurgeCLIAuthRequestsBatch(ctx, now.Add(-time.Hour), 1000)
	if err != nil || delReqs < 1 {
		t.Fatalf("PurgeCLIAuthRequestsBatch = (%d, %v), want >=1", delReqs, err)
	}
	if _, err := repo.FindCLIAuthRequestByTokenHash(ctx, oldReq.RequestTokenHash()); !errors.Is(err, domain.ErrCLIAuthRequestNotFound) {
		t.Fatalf("expected old request purged, got err=%v", err)
	}
	if _, err := repo.FindCLIAuthRequestByTokenHash(ctx, keepReq.RequestTokenHash()); err != nil {
		t.Fatalf("expected request within 1h retention kept, got err=%v", err)
	}

	// PurgeExpiredCLITokensBatch: deletes expired + revoked > 1h, keeps active & recently revoked (< 1h)
	expTokID := uuid.New()
	oldRevTokID := uuid.New()
	recentRevTokID := uuid.New()
	for _, seed := range []struct {
		id    uuid.UUID
		exp   time.Time
		revAt *time.Time
	}{
		{expTokID, now.Add(-time.Minute), nil},
		{oldRevTokID, now.Add(10 * time.Hour), ptrTime(now.Add(-2 * time.Hour))},
		{recentRevTokID, now.Add(10 * time.Hour), ptrTime(now.Add(-15 * time.Minute))},
	} {
		if _, err := pool.Exec(ctx, `
			INSERT INTO cli_tokens (id, user_id, token_hash, device_name, last_used_at, expires_at, revoked_at, created_at)
			VALUES ($1, $2, $3, 'PurgeDev', $4, $5, $6, $4)
		`, seed.id, user1.ID(), sha256Hex("purge-"+seed.id.String()), now.Add(-3*time.Hour), seed.exp, seed.revAt); err != nil {
			t.Fatalf("seed purge token: %v", err)
		}
	}

	delToks, err := repo.PurgeExpiredCLITokensBatch(ctx, now, now.Add(-time.Hour), 1000)
	if err != nil || delToks < 2 {
		t.Fatalf("PurgeExpiredCLITokensBatch = (%d, %v), want >=2", delToks, err)
	}
	var keptRecent, keptActive, goneOld int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM cli_tokens WHERE id = $1`, recentRevTokID).Scan(&keptRecent)
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM cli_tokens WHERE id = $1`, tok2ID).Scan(&keptActive)
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM cli_tokens WHERE id IN ($1, $2)`, expTokID, oldRevTokID).Scan(&goneOld)
	if keptRecent != 1 || keptActive != 1 || goneOld != 0 {
		t.Fatalf("purge assertions failed: keptRecent=%d keptActive=%d goneOld=%d", keptRecent, keptActive, goneOld)
	}
}

func ptrTime(t time.Time) *time.Time { return &t }


