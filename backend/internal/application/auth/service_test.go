package auth

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

type fakeOAuthProvider struct {
	profile domain.OAuthIdentityProfile
	err     error
}

func (f *fakeOAuthProvider) AuthorizeURL(state, redirectURI string) string {
	return "https://github.com/login/oauth/authorize?state=" + state + "&redirect_uri=" + redirectURI
}

func (f *fakeOAuthProvider) ExchangeCode(_ context.Context, code, _ string) (string, error) {
	if code == "" {
		return "", errors.New("missing code")
	}
	return "gho_fake_token", nil
}

func (f *fakeOAuthProvider) FetchUserProfile(_ context.Context, _ string) (domain.OAuthIdentityProfile, error) {
	if f.err != nil {
		return domain.OAuthIdentityProfile{}, f.err
	}
	return f.profile, nil
}

type memAuthRepo struct {
	users    map[uuid.UUID]*domain.User
	sessions map[string]*domain.Session
}

func newMemAuthRepo() *memAuthRepo {
	return &memAuthRepo{
		users:    map[uuid.UUID]*domain.User{},
		sessions: map[string]*domain.Session{},
	}
}

func (m *memAuthRepo) UpsertUserByOAuthIdentityWithDefaultTrip(_ context.Context, profile domain.OAuthIdentityProfile, now time.Time) (*domain.User, error) {
	for _, u := range m.users {
		if u.Email().String() == profile.VerifiedEmail.String() {
			return u, nil
		}
	}
	u, err := domain.NewUser(profile.VerifiedEmail.String(), profile.DisplayName, profile.AvatarURL, now)
	if err != nil {
		return nil, err
	}
	m.users[u.ID()] = u
	return u, nil
}

func (m *memAuthRepo) FindUserByID(_ context.Context, userID uuid.UUID) (*domain.User, error) {
	u, ok := m.users[userID]
	if !ok {
		return nil, domain.ErrUserNotFound
	}
	return u, nil
}

func (m *memAuthRepo) CreateSession(_ context.Context, s *domain.Session) error {
	m.sessions[s.TokenHash()] = s
	return nil
}

func (m *memAuthRepo) FindActiveSessionByTokenHash(_ context.Context, tokenHash string, now time.Time) (*domain.Session, *domain.User, error) {
	s, ok := m.sessions[tokenHash]
	if !ok {
		return nil, nil, domain.ErrUnauthorized
	}
	if err := s.ValidateAt(now); err != nil {
		return nil, nil, domain.ErrUnauthorized
	}
	u, ok := m.users[s.UserID()]
	if !ok {
		return nil, nil, domain.ErrUnauthorized
	}
	return s, u, nil
}

func (m *memAuthRepo) RevokeSessionByTokenHash(_ context.Context, tokenHash string, revokedAt time.Time) error {
	if s, ok := m.sessions[tokenHash]; ok {
		s.Revoke(revokedAt)
	}
	return nil
}

func (m *memAuthRepo) PurgeExpiredSessionsBatch(_ context.Context, _ time.Time, _ int) (int64, error) {
	return 0, nil
}

func TestAuthService_StartLoginOpenRedirectSanitizationAndCallback(t *testing.T) {
	now := time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	email, _ := domain.NewEmail("linyu@spotway.app")
	provider := &fakeOAuthProvider{
		profile: domain.OAuthIdentityProfile{
			Provider:       domain.ProviderGitHub,
			ProviderUserID: "123456",
			ProviderLogin:  "linyu-dev",
			DisplayName:    "林屿",
			VerifiedEmail:  email,
			AvatarURL:      "https://avatars.example/1.png",
		},
	}
	repo := newMemAuthRepo()
	svc := NewService(repo, provider, Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "super-secret-32-bytes-hmac-key!!",
	})
	svc.now = func() time.Time { return now }

	// Open redirect attempt must sanitize to "/"
	start, err := svc.StartGitHubLogin("https://evil.com/phish")
	if err != nil {
		t.Fatalf("StartGitHubLogin failed: %v", err)
	}
	if !strings.Contains(start.AuthorizeURL, "state=") {
		t.Fatalf("expected state in authorize URL: %s", start.AuthorizeURL)
	}

	// Tampered state cookie must fail with ErrInvalidOAuthState
	if _, err := svc.CompleteGitHubCallback(context.Background(), "code123", start.Nonce, start.StateCookieValue+"tamper"); !errors.Is(err, domain.ErrInvalidOAuthState) {
		t.Fatalf("expected ErrInvalidOAuthState for tampered cookie, got %v", err)
	}

	// Mismatched query state must fail with ErrInvalidOAuthState
	if _, err := svc.CompleteGitHubCallback(context.Background(), "code123", "wrong-nonce", start.StateCookieValue); !errors.Is(err, domain.ErrInvalidOAuthState) {
		t.Fatalf("expected ErrInvalidOAuthState for mismatched nonce, got %v", err)
	}

	// Expired state (after 10 minutes) must fail
	svc.now = func() time.Time { return now.Add(11 * time.Minute) }
	if _, err := svc.CompleteGitHubCallback(context.Background(), "code123", start.Nonce, start.StateCookieValue); !errors.Is(err, domain.ErrInvalidOAuthState) {
		t.Fatalf("expected ErrInvalidOAuthState for expired cookie, got %v", err)
	}

	// Valid callback succeeds, sanitizes redirect to frontend root, issues session
	svc.now = func() time.Time { return now.Add(2 * time.Minute) }
	res, err := svc.CompleteGitHubCallback(context.Background(), "code123", start.Nonce, start.StateCookieValue)
	if err != nil {
		t.Fatalf("CompleteGitHubCallback failed: %v", err)
	}
	if res.RedirectURL != "http://localhost:3000/" {
		t.Fatalf("expected sanitized redirect http://localhost:3000/, got %q", res.RedirectURL)
	}
	if res.SessionToken == "" {
		t.Fatalf("expected non-empty session token")
	}

	// AuthenticateSession succeeds before logout, fails after logout
	user, err := svc.AuthenticateSession(context.Background(), res.SessionToken)
	if err != nil || user.Email().String() != "linyu@spotway.app" {
		t.Fatalf("AuthenticateSession failed: user=%v err=%v", user, err)
	}
	if err := svc.Logout(context.Background(), res.SessionToken); err != nil {
		t.Fatalf("Logout failed: %v", err)
	}
	if _, err := svc.AuthenticateSession(context.Background(), res.SessionToken); !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized after logout, got %v", err)
	}
}

func TestAuthService_RejectsMissingVerifiedEmail(t *testing.T) {
	provider := &fakeOAuthProvider{err: domain.ErrVerifiedEmailRequired}
	svc := NewService(newMemAuthRepo(), provider, Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "super-secret-32-bytes-hmac-key!!",
	})
	start, err := svc.StartGitHubLogin("/schedule")
	if err != nil {
		t.Fatalf("StartGitHubLogin failed: %v", err)
	}
	_, err = svc.CompleteGitHubCallback(context.Background(), "code123", start.Nonce, start.StateCookieValue)
	if !errors.Is(err, domain.ErrVerifiedEmailRequired) {
		t.Fatalf("expected ErrVerifiedEmailRequired, got %v", err)
	}
}

func TestAuthService_RejectsEmptyOAuthStateSecret(t *testing.T) {
	svc := NewService(newMemAuthRepo(), &fakeOAuthProvider{}, Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "",
	})
	if _, err := svc.StartGitHubLogin("/"); err == nil {
		t.Fatalf("expected error when starting login with empty OAUTH_STATE_SECRET")
	}
	if _, err := svc.CompleteGitHubCallback(context.Background(), "c1", "n1", "payload.sig"); !errors.Is(err, domain.ErrInvalidOAuthState) {
		t.Fatalf("expected ErrInvalidOAuthState when verifying with empty secret, got %v", err)
	}
}
