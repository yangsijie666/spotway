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

	rehydrated, err := RehydrateUser(u.ID(), "alice@example.com", "林屿", "https://avatars.example/1.png", now, now)
	if err != nil {
		t.Fatalf("RehydrateUser failed: %v", err)
	}
	if rehydrated.DisplayName() != "林屿" || rehydrated.AvatarURL() != "https://avatars.example/1.png" {
		t.Fatalf("unexpected rehydrated user: %+v", rehydrated)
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
	if _, err := RehydrateUser(uuid.Nil, "u@spotway.app", "A", "", now, now); !errors.Is(err, ErrUserNotFound) {
		t.Fatalf("expected ErrUserNotFound for nil user id")
	}
	if _, err := RehydrateUser(uid, "invalid", "A", "", now, now); !errors.Is(err, ErrVerifiedEmailRequired) {
		t.Fatalf("expected ErrVerifiedEmailRequired for invalid email in RehydrateUser")
	}
}
