package auth

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestEmail_NormalizationAndValidation(t *testing.T) {
	email, err := NewEmail("  LinYu@SpotWay.APP  ")
	if err != nil {
		t.Fatalf("expected valid email, got %v", err)
	}
	if email.String() != "linyu@spotway.app" {
		t.Fatalf("expected normalized lowercase email, got %q", email.String())
	}

	for _, bad := range []string{"", "   ", "not-an-email", "@spotway.app", "user@"} {
		if _, err := NewEmail(bad); !errors.Is(err, ErrVerifiedEmailRequired) {
			t.Fatalf("expected ErrVerifiedEmailRequired for %q, got %v", bad, err)
		}
	}
}

func TestUser_NewAndRehydrate(t *testing.T) {
	now := time.Date(2026, 12, 8, 8, 0, 0, 0, time.UTC)
	u, err := NewUser("Alice@Example.com", "", "", now)
	if err != nil {
		t.Fatalf("NewUser failed: %v", err)
	}
	if u.ID() == uuid.Nil {
		t.Fatalf("expected non-nil user UUID")
	}
	if u.Email().String() != "alice@example.com" {
		t.Fatalf("expected lowercase email, got %q", u.Email().String())
	}
	// Empty display name falls back to email local part; empty avatar is valid
	if u.DisplayName() != "alice" {
		t.Fatalf("expected fallback display name 'alice', got %q", u.DisplayName())
	}
	if u.AvatarURL() != "" {
		t.Fatalf("expected empty avatar URL allowed, got %q", u.AvatarURL())
	}
	if u.IsActive() || u.ActivatedAt() != nil || u.AccessStatus() != AccessStatusWaitlisted {
		t.Fatalf("expected new user to be waitlisted, got active=%v activatedAt=%v status=%q", u.IsActive(), u.ActivatedAt(), u.AccessStatus())
	}

	// Activate should transition waitlisted -> active monotonically with UTC timestamp
	cst := time.FixedZone("CST", 8*3600)
	act1 := time.Date(2026, 12, 9, 20, 0, 0, 0, cst)
	u.Activate(act1)
	if !u.IsActive() || u.AccessStatus() != AccessStatusActive || u.ActivatedAt() == nil {
		t.Fatalf("expected user active after Activate")
	}
	if u.ActivatedAt().Location() != time.UTC || !u.ActivatedAt().Equal(act1.UTC()) {
		t.Fatalf("expected UTC activatedAt %v, got %v (%v)", act1.UTC(), u.ActivatedAt(), u.ActivatedAt().Location())
	}
	// Monotonic: second Activate does not overwrite original timestamp
	act2 := act1.Add(2 * time.Hour)
	u.Activate(act2)
	if !u.ActivatedAt().Equal(act1.UTC()) {
		t.Fatalf("expected Activate to be monotonic, got %v want %v", u.ActivatedAt(), act1.UTC())
	}

	// Rehydrate waitlisted user
	rehydratedWaitlisted, err := RehydrateUser(u.ID(), "alice@example.com", "林屿", "https://avatars.example/1.png", now, now, nil)
	if err != nil {
		t.Fatalf("RehydrateUser waitlisted failed: %v", err)
	}
	if rehydratedWaitlisted.DisplayName() != "林屿" || rehydratedWaitlisted.AvatarURL() != "https://avatars.example/1.png" {
		t.Fatalf("unexpected rehydrated user: %+v", rehydratedWaitlisted)
	}
	if rehydratedWaitlisted.IsActive() || rehydratedWaitlisted.AccessStatus() != AccessStatusWaitlisted {
		t.Fatalf("expected rehydrated waitlisted user, got %q", rehydratedWaitlisted.AccessStatus())
	}

	// Rehydrate active user copies & normalizes activatedAt to UTC
	srcAct := time.Date(2026, 12, 9, 18, 30, 0, 0, cst)
	rehydratedActive, err := RehydrateUser(u.ID(), "alice@example.com", "林屿", "https://avatars.example/1.png", now, now, &srcAct)
	if err != nil {
		t.Fatalf("RehydrateUser active failed: %v", err)
	}
	origUTC := srcAct.UTC()
	srcAct = srcAct.Add(24 * time.Hour) // mutate caller's variable
	if !rehydratedActive.IsActive() || rehydratedActive.AccessStatus() != AccessStatusActive {
		t.Fatalf("expected rehydrated active user")
	}
	if rehydratedActive.ActivatedAt() == nil || rehydratedActive.ActivatedAt().Location() != time.UTC || !rehydratedActive.ActivatedAt().Equal(origUTC) {
		t.Fatalf("expected independent UTC copy %v, got %v", origUTC, rehydratedActive.ActivatedAt())
	}
}

func TestSession_30DayTTLAndValidity(t *testing.T) {
	now := time.Date(2026, 12, 8, 8, 0, 0, 0, time.UTC)
	uid := uuid.New()
	hash := "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

	s, err := NewSession(uid, hash, now)
	if err != nil {
		t.Fatalf("NewSession failed: %v", err)
	}
	wantExp := now.Add(30 * 24 * time.Hour)
	if !s.ExpiresAt().Equal(wantExp) {
		t.Fatalf("expected 30-day expiry %v, got %v", wantExp, s.ExpiresAt())
	}
	if err := s.ValidateAt(now.Add(29 * 24 * time.Hour)); err != nil {
		t.Fatalf("expected active session, got %v", err)
	}
	if err := s.ValidateAt(wantExp.Add(time.Second)); !errors.Is(err, ErrSessionExpired) {
		t.Fatalf("expected ErrSessionExpired after TTL, got %v", err)
	}

	s.Revoke(now.Add(time.Hour))
	if err := s.ValidateAt(now.Add(2 * time.Hour)); !errors.Is(err, ErrSessionRevoked) {
		t.Fatalf("expected ErrSessionRevoked after revoke, got %v", err)
	}
	if s.ID() == uuid.Nil || s.UserID() != uid || s.TokenHash() != hash || s.RevokedAt() == nil || s.CreatedAt().IsZero() {
		t.Fatalf("unexpected session getters")
	}

	if _, err := NewSession(uuid.Nil, hash, now); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for nil userID")
	}
	if _, err := NewSession(uid, "short", now); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for short token hash")
	}

	revAt := now.Add(time.Minute)
	rs, err := RehydrateSession(s.ID(), uid, hash, s.ExpiresAt(), &revAt, now)
	if err != nil {
		t.Fatalf("RehydrateSession failed: %v", err)
	}
	if err := rs.ValidateAt(now.Add(2 * time.Minute)); !errors.Is(err, ErrSessionRevoked) {
		t.Fatalf("expected revoked rehydrated session")
	}
	if _, err := RehydrateSession(uuid.Nil, uid, hash, s.ExpiresAt(), nil, now); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for nil session ID")
	}
}

func TestUserIdentity_AndEdgeCases(t *testing.T) {
	now := time.Date(2026, 12, 8, 8, 0, 0, 0, time.UTC)
	uid := uuid.New()

	ident, err := NewUserIdentity(uid, " GitHub ", "123456", "linyu-dev", "LinYu@SpotWay.app", now)
	if err != nil {
		t.Fatalf("NewUserIdentity failed: %v", err)
	}
	if ident.ID() == uuid.Nil || ident.UserID() != uid || ident.Provider() != "github" ||
		ident.ProviderUserID() != "123456" || ident.ProviderLogin() != "linyu-dev" ||
		ident.ProviderEmail().String() != "linyu@spotway.app" {
		t.Fatalf("unexpected identity fields: %+v", ident)
	}

	if _, err := NewUserIdentity(uuid.Nil, "github", "123", "a", "a@b.com", now); !errors.Is(err, ErrInvalidIdentity) {
		t.Fatalf("expected ErrInvalidIdentity for nil user")
	}
	if _, err := NewUserIdentity(uid, "", "123", "a", "a@b.com", now); !errors.Is(err, ErrInvalidIdentity) {
		t.Fatalf("expected ErrInvalidIdentity for empty provider")
	}
	if _, err := NewUserIdentity(uid, "github", "123", "a", "bad-email", now); !errors.Is(err, ErrVerifiedEmailRequired) {
		t.Fatalf("expected ErrVerifiedEmailRequired for invalid email")
	}

	// Long display name truncation to 80 runes & RehydrateUser invalid checks
	longName := string(make([]rune, 95))
	for range 95 {
		_ = longName
	}
	r95 := make([]rune, 95)
	for i := range r95 {
		r95[i] = '旅'
	}
	u, err := NewUser("u@spotway.app", string(r95), "", time.Time{})
	if err != nil {
		t.Fatalf("NewUser with long name failed: %v", err)
	}
	if len([]rune(u.DisplayName())) != 80 {
		t.Fatalf("expected 80 rune display name, got %d", len([]rune(u.DisplayName())))
	}
	if u.CreatedAt().IsZero() || u.UpdatedAt().IsZero() {
		t.Fatalf("expected non-zero timestamps")
	}
	if _, err := RehydrateUser(uuid.Nil, "u@spotway.app", "A", "", now, now, nil); !errors.Is(err, ErrUserNotFound) {
		t.Fatalf("expected ErrUserNotFound for nil user id")
	}
	if _, err := RehydrateUser(uid, "invalid", "A", "", now, now, nil); !errors.Is(err, ErrVerifiedEmailRequired) {
		t.Fatalf("expected ErrVerifiedEmailRequired for invalid email in RehydrateUser")
	}
}

func TestInviteCode_NormalizeAndGenerate(t *testing.T) {
	got, err := NormalizeInviteCode("  spot-7k9m-2pxq \t\n")
	if err != nil {
		t.Fatalf("expected valid normalized code, got %v", err)
	}
	if got != "SPOT-7K9M-2PXQ" {
		t.Fatalf("expected SPOT-7K9M-2PXQ, got %q", got)
	}

	// Boundary lengths: 4 and 32 allowed; 3 and 33 rejected; illegal chars rejected
	if got4, err := NormalizeInviteCode("ab12"); err != nil || got4 != "AB12" {
		t.Fatalf("expected 4-char code valid, got %q err=%v", got4, err)
	}
	code32 := "ABCD1234-EFGH5678-JKMN9234-PQRS5"
	if len(code32) != 32 {
		t.Fatalf("test bug: expected len 32, got %d", len(code32))
	}
	if _, err := NormalizeInviteCode(code32); err != nil {
		t.Fatalf("expected 32-char code valid, got %v", err)
	}

	for _, bad := range []string{"", "   ", "ABC", code32 + "X", "SPOT_1234", "SPOT 1234", "邀请码1234"} {
		if _, err := NormalizeInviteCode(bad); !errors.Is(err, ErrInviteCodeInvalid) {
			t.Fatalf("expected ErrInviteCodeInvalid for %q, got %v", bad, err)
		}
	}

	// GenerateRandomInviteCode: SPOT-XXXX-XXXX with unambiguous 31-char alphabet (no 0/O/1/I/L)
	seen := make(map[string]struct{}, 100)
	for range 100 {
		code, err := GenerateRandomInviteCode()
		if err != nil {
			t.Fatalf("GenerateRandomInviteCode failed: %v", err)
		}
		if len(code) != 14 || code[:5] != "SPOT-" || code[9] != '-' {
			t.Fatalf("expected SPOT-XXXX-XXXX format, got %q", code)
		}
		randPart := code[5:9] + code[10:14]
		for _, ch := range randPart {
			if ch == '0' || ch == 'O' || ch == '1' || ch == 'I' || ch == 'L' {
				t.Fatalf("generated code %q contains ambiguous char %q", code, ch)
			}
		}
		if _, err := NormalizeInviteCode(code); err != nil {
			t.Fatalf("generated code %q failed NormalizeInviteCode: %v", code, err)
		}
		seen[code] = struct{}{}
	}
	if len(seen) < 95 {
		t.Fatalf("expected high-entropy unique codes, got %d unique out of 100", len(seen))
	}
}

func TestInviteCode_StatusAtAndValidateRedeemableAt(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	future := now.Add(24 * time.Hour)
	past := now.Add(-time.Minute)
	revoked := now.Add(-time.Second)

	activeCode, err := NewInviteCode("spot-2026-beta", 3, &future, "  batch 1  ", now)
	if err != nil {
		t.Fatalf("NewInviteCode failed: %v", err)
	}
	if activeCode.Code() != "SPOT-2026-BETA" || activeCode.MaxUses() != 3 || activeCode.UsedCount() != 0 || activeCode.Note() != "batch 1" {
		t.Fatalf("unexpected invite code fields: %+v", activeCode)
	}
	if activeCode.StatusAt(now) != InviteCodeStatusActive {
		t.Fatalf("expected active status, got %q", activeCode.StatusAt(now))
	}
	if err := activeCode.ValidateRedeemableAt(now); err != nil {
		t.Fatalf("expected redeemable active code, got %v", err)
	}

	// Exhausted
	exhausted, err := RehydrateInviteCode(uuid.New(), "SPOT-FULL-1111", 2, 2, &future, nil, "", now)
	if err != nil {
		t.Fatalf("RehydrateInviteCode exhausted failed: %v", err)
	}
	if exhausted.StatusAt(now) != InviteCodeStatusExhausted {
		t.Fatalf("expected exhausted, got %q", exhausted.StatusAt(now))
	}
	if err := exhausted.ValidateRedeemableAt(now); !errors.Is(err, ErrInviteCodeUnavailable) {
		t.Fatalf("expected ErrInviteCodeUnavailable for exhausted, got %v", err)
	}

	// Expired (at exact expiry or after)
	expired, err := RehydrateInviteCode(uuid.New(), "SPOT-EXP1-2222", 5, 0, &past, nil, "", now)
	if err != nil {
		t.Fatalf("RehydrateInviteCode expired failed: %v", err)
	}
	if expired.StatusAt(now) != InviteCodeStatusExpired {
		t.Fatalf("expected expired, got %q", expired.StatusAt(now))
	}
	if activeCode.StatusAt(future) != InviteCodeStatusExpired {
		t.Fatalf("expected expired at exact expires_at boundary, got %q", activeCode.StatusAt(future))
	}
	if err := expired.ValidateRedeemableAt(now); !errors.Is(err, ErrInviteCodeUnavailable) {
		t.Fatalf("expected ErrInviteCodeUnavailable for expired, got %v", err)
	}

	// Revoked takes precedence over expired/exhausted
	rev, err := RehydrateInviteCode(uuid.New(), "SPOT-REV1-3333", 1, 1, &past, &revoked, "", now)
	if err != nil {
		t.Fatalf("RehydrateInviteCode revoked failed: %v", err)
	}
	if rev.StatusAt(now) != InviteCodeStatusRevoked {
		t.Fatalf("expected revoked precedence, got %q", rev.StatusAt(now))
	}
	if err := rev.ValidateRedeemableAt(now); !errors.Is(err, ErrInviteCodeUnavailable) {
		t.Fatalf("expected ErrInviteCodeUnavailable for revoked, got %v", err)
	}

	// Invalid construction invariants
	if _, err := NewInviteCode("SPOT-BAD1", 0, nil, "", now); !errors.Is(err, ErrInviteCodeInvalid) {
		t.Fatalf("expected ErrInviteCodeInvalid for maxUses=0, got %v", err)
	}
	if _, err := RehydrateInviteCode(uuid.New(), "SPOT-BAD2", 1, 2, nil, nil, "", now); !errors.Is(err, ErrInviteCodeInvalid) {
		t.Fatalf("expected ErrInviteCodeInvalid for usedCount > maxUses, got %v", err)
	}
}

func TestOAuthProvider_SupportAndErrors(t *testing.T) {
	if ProviderGitHub != "github" {
		t.Fatalf("expected ProviderGitHub to be 'github', got %q", ProviderGitHub)
	}
	if ProviderGitee != "gitee" {
		t.Fatalf("expected ProviderGitee to be 'gitee', got %q", ProviderGitee)
	}
	if !IsSupportedOAuthProvider(ProviderGitHub) {
		t.Fatalf("expected github to be supported")
	}
	if !IsSupportedOAuthProvider(ProviderGitee) {
		t.Fatalf("expected gitee to be supported")
	}
	for _, unsupported := range []string{"", "google", "GITHUB", " gitee ", "wechat"} {
		if IsSupportedOAuthProvider(unsupported) {
			t.Fatalf("expected %q not to be supported", unsupported)
		}
	}
	if ErrOAuthProviderNotConfigured == nil || ErrOAuthProviderNotConfigured.Error() != "oauth provider is not configured" {
		t.Fatalf("unexpected ErrOAuthProviderNotConfigured: %v", ErrOAuthProviderNotConfigured)
	}
}
