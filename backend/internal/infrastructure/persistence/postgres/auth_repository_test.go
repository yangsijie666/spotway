package postgres

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

func openTestPool(t *testing.T) *testPoolHelper {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:5432/spotway?sslmode=disable"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	pool, err := NewPool(ctx, dsn, 5)
	if err != nil {
		t.Skipf("postgres pool unavailable at %s: %v", dsn, err)
	}
	t.Cleanup(func() {
		pool.Close()
	})
	return &testPoolHelper{pool: pool}
}

type testPoolHelper struct {
	pool interface {
		Close()
	}
}

func TestAuthRepository_EmailMergeIdentityStabilityAndDefaultTrip(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:5432/spotway?sslmode=disable"
	}
	ctx := context.Background()
	pool, err := NewPool(ctx, dsn, 5)
	if err != nil {
		t.Skipf("postgres unavailable: %v", err)
	}
	t.Cleanup(pool.Close)

	repo := NewAuthRepository(pool)
	now := time.Now().UTC().Truncate(time.Microsecond)
	uniq := uuid.NewString()[:8]
	email1, _ := domain.NewEmail("user-" + uniq + "@spotway.app")
	ghUID := "gh-" + uniq

	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), `DELETE FROM users WHERE email = $1`, email1.String()); err != nil {
			t.Errorf("cleanup auth test user %s: %v", email1.String(), err)
		}
	})

	// 1. First GitHub login creates user + identity + default 3-day empty trip
	u1, err := repo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domain.OAuthIdentityProfile{
		Provider:       domain.ProviderGitHub,
		ProviderUserID: ghUID,
		ProviderLogin:  "linyu-" + uniq,
		DisplayName:    "林屿",
		VerifiedEmail:  email1,
		AvatarURL:      "https://avatars.example/u1.png",
	}, now)
	if err != nil {
		t.Fatalf("first upsert failed: %v", err)
	}
	if u1.IsActive() || u1.AccessStatus() != domain.AccessStatusWaitlisted {
		t.Fatalf("expected newly created OAuth user to be waitlisted, got status=%q activatedAt=%v", u1.AccessStatus(), u1.ActivatedAt())
	}

	var tripCount, dayCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM trips WHERE owner_user_id = $1`, u1.ID()).Scan(&tripCount); err != nil {
		t.Fatalf("query trips count: %v", err)
	}
	if tripCount != 1 {
		t.Fatalf("expected 1 default trip created, got %d", tripCount)
	}
	if err := pool.QueryRow(ctx, `
		SELECT count(*) FROM trip_days td
		JOIN trips tr ON tr.id = td.trip_id
		WHERE tr.owner_user_id = $1
	`, u1.ID()).Scan(&dayCount); err != nil {
		t.Fatalf("query days count: %v", err)
	}
	if dayCount != 1 {
		t.Fatalf("expected 1 default trip_day created, got %d", dayCount)
	}

	// Activate u1 in DB and verify subsequent OAuth upserts, FindUserByID, and session lookup preserve activated_at
	activatedAt := now.Add(30 * time.Second)
	if _, err := pool.Exec(ctx, `UPDATE users SET activated_at = $2 WHERE id = $1`, u1.ID(), activatedAt); err != nil {
		t.Fatalf("mark user active: %v", err)
	}

	// 2. Another OAuth provider with same verified email merges to SAME users.id without duplicating trip or clearing activated_at
	u2, err := repo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domain.OAuthIdentityProfile{
		Provider:       "google",
		ProviderUserID: "goog-" + uniq,
		ProviderLogin:  "linyu.g",
		DisplayName:    "林屿 G",
		VerifiedEmail:  email1,
		AvatarURL:      "https://avatars.example/u2.png",
	}, now.Add(time.Minute))
	if err != nil {
		t.Fatalf("second provider upsert failed: %v", err)
	}
	if u2.ID() != u1.ID() {
		t.Fatalf("expected same verified email to merge to user %s, got %s", u1.ID(), u2.ID())
	}
	if !u2.IsActive() || u2.ActivatedAt() == nil || !u2.ActivatedAt().Equal(activatedAt) {
		t.Fatalf("expected email-merge upsert to preserve activated_at=%v, got %v", activatedAt, u2.ActivatedAt())
	}

	// 3. User later changes GitHub email -> still matches (github, ghUID) without splitting user or clearing activated_at
	emailChanged, _ := domain.NewEmail("changed-" + uniq + "@spotway.app")
	u3, err := repo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domain.OAuthIdentityProfile{
		Provider:       domain.ProviderGitHub,
		ProviderUserID: ghUID,
		ProviderLogin:  "linyu-" + uniq,
		DisplayName:    "林屿 New",
		VerifiedEmail:  emailChanged,
		AvatarURL:      "",
	}, now.Add(2*time.Minute))
	if err != nil {
		t.Fatalf("changed email upsert failed: %v", err)
	}
	if u3.ID() != u1.ID() {
		t.Fatalf("expected identity lookup to preserve user %s when GitHub email changes, got %s", u1.ID(), u3.ID())
	}
	if !u3.IsActive() || u3.ActivatedAt() == nil || !u3.ActivatedAt().Equal(activatedAt) {
		t.Fatalf("expected identity-match upsert to preserve activated_at=%v, got %v", activatedAt, u3.ActivatedAt())
	}

	foundUser, err := repo.FindUserByID(ctx, u1.ID())
	if err != nil {
		t.Fatalf("FindUserByID failed: %v", err)
	}
	if !foundUser.IsActive() || foundUser.ActivatedAt() == nil || !foundUser.ActivatedAt().Equal(activatedAt) {
		t.Fatalf("expected FindUserByID to return activated_at=%v, got %v", activatedAt, foundUser.ActivatedAt())
	}

	// 4. Session lifecycle + batch purge
	hash := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"[:56] + uniq
	sess, err := domain.NewSession(u1.ID(), hash, now)
	if err != nil {
		t.Fatalf("NewSession failed: %v", err)
	}
	if err := repo.CreateSession(ctx, sess); err != nil {
		t.Fatalf("CreateSession failed: %v", err)
	}
	gotSess, gotUser, err := repo.FindActiveSessionByTokenHash(ctx, hash, now.Add(time.Hour))
	if err != nil || gotSess.ID() != sess.ID() || gotUser.ID() != u1.ID() {
		t.Fatalf("FindActiveSessionByTokenHash failed: sess=%v user=%v err=%v", gotSess, gotUser, err)
	}
	if !gotUser.IsActive() || gotUser.ActivatedAt() == nil || !gotUser.ActivatedAt().Equal(activatedAt) {
		t.Fatalf("expected session lookup to return activated_at=%v, got %v", activatedAt, gotUser.ActivatedAt())
	}
	if err := repo.RevokeSessionByTokenHash(ctx, hash, now.Add(2*time.Hour)); err != nil {
		t.Fatalf("RevokeSessionByTokenHash failed: %v", err)
	}
	if _, _, err := repo.FindActiveSessionByTokenHash(ctx, hash, now.Add(3*time.Hour)); err == nil {
		t.Fatalf("expected revoked session to fail active lookup")
	}
	purged, err := repo.PurgeExpiredSessionsBatch(ctx, now.Add(4*time.Hour), 1000)
	if err != nil || purged < 1 {
		t.Fatalf("expected revoked session purged, got purged=%d err=%v", purged, err)
	}
}

func TestAuthRepository_GiteeWaitlistCrossProviderAvatarPreservationAndNumericIDIsolation(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:6432/spotway?sslmode=disable"
	}
	ctx := context.Background()
	pool, err := NewPool(ctx, dsn, 5)
	if err != nil {
		t.Skipf("postgres unavailable at %s: %v", dsn, err)
	}
	t.Cleanup(pool.Close)

	repo := NewAuthRepository(pool)
	now := time.Now().UTC().Truncate(time.Microsecond)
	uniq := uuid.NewString()[:8]

	newGiteeEmail, _ := domain.NewEmail("gitee-new-" + uniq + "@spotway.app")
	sharedEmail, _ := domain.NewEmail("shared-" + uniq + "@spotway.app")
	isoGHEmail, _ := domain.NewEmail("iso-gh-" + uniq + "@spotway.app")
	isoGiteeEmail, _ := domain.NewEmail("iso-gitee-" + uniq + "@spotway.app")
	sharedNumericUID := "99" + uniq

	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE email = ANY($1)`, []string{
			newGiteeEmail.String(),
			sharedEmail.String(),
			isoGHEmail.String(),
			isoGiteeEmail.String(),
		})
	})

	// 1. Brand-new Gitee user -> waitlisted (activated_at IS NULL) + 1 default 1-day trip
	newGiteeUser, err := repo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domain.OAuthIdentityProfile{
		Provider:       domain.ProviderGitee,
		ProviderUserID: "gitee-new-" + uniq,
		ProviderLogin:  "gitee_new_" + uniq,
		DisplayName:    "新旅人",
		VerifiedEmail:  newGiteeEmail,
		AvatarURL:      "",
	}, now)
	if err != nil {
		t.Fatalf("new gitee user upsert failed: %v", err)
	}
	if newGiteeUser.IsActive() || newGiteeUser.ActivatedAt() != nil || newGiteeUser.AccessStatus() != domain.AccessStatusWaitlisted {
		t.Fatalf("expected new gitee user waitlisted, got status=%q activatedAt=%v", newGiteeUser.AccessStatus(), newGiteeUser.ActivatedAt())
	}
	var tripCount, dayCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM trips WHERE owner_user_id = $1`, newGiteeUser.ID()).Scan(&tripCount); err != nil || tripCount != 1 {
		t.Fatalf("expected 1 default trip for new gitee user, got count=%d err=%v", tripCount, err)
	}
	if err := pool.QueryRow(ctx, `
		SELECT count(*) FROM trip_days td JOIN trips tr ON tr.id = td.trip_id WHERE tr.owner_user_id = $1
	`, newGiteeUser.ID()).Scan(&dayCount); err != nil || dayCount != 1 {
		t.Fatalf("expected 1 default trip_day for new gitee user, got count=%d err=%v", dayCount, err)
	}

	// 2. Activated GitHub user with real avatar -> same-email Gitee login with empty avatar preserves user_id, activated_at, and avatar_url
	ghRealAvatar := "https://avatars.githubusercontent.com/u/12345?v=4"
	ghUser, err := repo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domain.OAuthIdentityProfile{
		Provider:       domain.ProviderGitHub,
		ProviderUserID: "gh-act-" + uniq,
		ProviderLogin:  "gh_act_" + uniq,
		DisplayName:    "林屿",
		VerifiedEmail:  sharedEmail,
		AvatarURL:      ghRealAvatar,
	}, now)
	if err != nil {
		t.Fatalf("github user upsert failed: %v", err)
	}
	activatedAt := now.Add(10 * time.Second)
	if _, err := pool.Exec(ctx, `UPDATE users SET activated_at = $2 WHERE id = $1`, ghUser.ID(), activatedAt); err != nil {
		t.Fatalf("activate github user: %v", err)
	}

	// First Gitee login (email-conflict merge branch) with empty avatar must NOT overwrite real avatar
	mergedUser, err := repo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domain.OAuthIdentityProfile{
		Provider:       domain.ProviderGitee,
		ProviderUserID: "gitee-link-" + uniq,
		ProviderLogin:  "gitee_link_" + uniq,
		DisplayName:    "林屿 Gitee",
		VerifiedEmail:  sharedEmail,
		AvatarURL:      "",
	}, now.Add(time.Minute))
	if err != nil {
		t.Fatalf("gitee email-merge upsert failed: %v", err)
	}
	if mergedUser.ID() != ghUser.ID() {
		t.Fatalf("expected merged user_id %s, got %s", ghUser.ID(), mergedUser.ID())
	}
	if !mergedUser.IsActive() || mergedUser.ActivatedAt() == nil || !mergedUser.ActivatedAt().Equal(activatedAt) {
		t.Fatalf("expected activated_at preserved %v, got %v", activatedAt, mergedUser.ActivatedAt())
	}
	if mergedUser.AvatarURL() != ghRealAvatar {
		t.Fatalf("expected email-conflict branch to preserve existing avatar %q, got %q", ghRealAvatar, mergedUser.AvatarURL())
	}

	// Second Gitee login (identity-hit branch) with empty avatar must STILL preserve real avatar
	reloginEmpty, err := repo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domain.OAuthIdentityProfile{
		Provider:       domain.ProviderGitee,
		ProviderUserID: "gitee-link-" + uniq,
		ProviderLogin:  "gitee_link_" + uniq,
		DisplayName:    "林屿 Gitee 2",
		VerifiedEmail:  sharedEmail,
		AvatarURL:      "",
	}, now.Add(2*time.Minute))
	if err != nil {
		t.Fatalf("gitee identity-hit relogin failed: %v", err)
	}
	if reloginEmpty.AvatarURL() != ghRealAvatar {
		t.Fatalf("expected identity-hit branch to preserve existing avatar %q, got %q", ghRealAvatar, reloginEmpty.AvatarURL())
	}

	// Third Gitee login with non-empty avatar updates avatar_url
	giteeRealAvatar := "https://foruda.gitee.com/avatar/real.png"
	reloginWithAvatar, err := repo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domain.OAuthIdentityProfile{
		Provider:       domain.ProviderGitee,
		ProviderUserID: "gitee-link-" + uniq,
		ProviderLogin:  "gitee_link_" + uniq,
		DisplayName:    "林屿 Gitee 3",
		VerifiedEmail:  sharedEmail,
		AvatarURL:      giteeRealAvatar,
	}, now.Add(3*time.Minute))
	if err != nil {
		t.Fatalf("gitee avatar update failed: %v", err)
	}
	if reloginWithAvatar.AvatarURL() != giteeRealAvatar {
		t.Fatalf("expected non-empty avatar updated to %q, got %q", giteeRealAvatar, reloginWithAvatar.AvatarURL())
	}

	// 3. Same numeric provider_user_id on GitHub vs Gitee with different emails must not collide
	isoGH, err := repo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domain.OAuthIdentityProfile{
		Provider:       domain.ProviderGitHub,
		ProviderUserID: sharedNumericUID,
		ProviderLogin:  "iso_gh",
		DisplayName:    "ISO GH",
		VerifiedEmail:  isoGHEmail,
		AvatarURL:      "",
	}, now)
	if err != nil {
		t.Fatalf("iso github upsert failed: %v", err)
	}
	isoGitee, err := repo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domain.OAuthIdentityProfile{
		Provider:       domain.ProviderGitee,
		ProviderUserID: sharedNumericUID,
		ProviderLogin:  "iso_gitee",
		DisplayName:    "ISO Gitee",
		VerifiedEmail:  isoGiteeEmail,
		AvatarURL:      "",
	}, now)
	if err != nil {
		t.Fatalf("iso gitee upsert failed: %v", err)
	}
	if isoGH.ID() == isoGitee.ID() {
		t.Fatalf("expected distinct users for same numeric provider_user_id across github and gitee")
	}
}
