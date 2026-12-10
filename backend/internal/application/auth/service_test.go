package auth

import (
	"context"
	"encoding/json"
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
	users          map[uuid.UUID]*domain.User
	sessions       map[string]*domain.Session
	findSessionErr error
	redeemErr      error
	redeemCalls    int
	lastRedeemCode string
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
	if m.findSessionErr != nil {
		return nil, nil, m.findSessionErr
	}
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

func (m *memAuthRepo) RedeemInviteCode(_ context.Context, userID uuid.UUID, normalizedCode string) error {
	m.redeemCalls++
	m.lastRedeemCode = normalizedCode
	if m.redeemErr != nil {
		return m.redeemErr
	}
	if u, ok := m.users[userID]; ok {
		u.Activate(time.Now().UTC())
	}
	return nil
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

func TestAuthService_AuthenticateSessionPropagatesInfraErrors(t *testing.T) {
	repo := newMemAuthRepo()
	svc := NewService(repo, &fakeOAuthProvider{}, Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "super-secret-32-bytes-hmac-key!!",
	})

	// Empty token -> ErrUnauthorized
	if _, err := svc.AuthenticateSession(context.Background(), "   "); !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for empty token, got %v", err)
	}

	// Known auth errors -> ErrUnauthorized
	for _, authErr := range []error{domain.ErrUnauthorized, domain.ErrSessionExpired, domain.ErrSessionRevoked} {
		repo.findSessionErr = authErr
		if _, err := svc.AuthenticateSession(context.Background(), "some-token"); !errors.Is(err, domain.ErrUnauthorized) {
			t.Fatalf("expected ErrUnauthorized for %v, got %v", authErr, err)
		}
	}

	// DB / PgBouncer infra error MUST propagate untouched (never swallowed into ErrUnauthorized)
	infraErr := errors.New("pgbouncer pool exhausted")
	repo.findSessionErr = infraErr
	_, err := svc.AuthenticateSession(context.Background(), "some-token")
	if !errors.Is(err, infraErr) {
		t.Fatalf("expected infra error %v propagated, got %v", infraErr, err)
	}
	if errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("infra error must NOT match ErrUnauthorized")
	}
}

func TestAuthService_UserDTOExposesAccessStatusWithoutActivatedAt(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	repo := newMemAuthRepo()
	u, err := domain.NewUser("linyu@spotway.app", "林屿", "", now)
	if err != nil {
		t.Fatalf("NewUser: %v", err)
	}
	repo.users[u.ID()] = u

	svc := NewService(repo, &fakeOAuthProvider{}, Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "super-secret-32-bytes-hmac-key!!",
	})

	dto, err := svc.GetCurrentUser(context.Background(), u.ID())
	if err != nil {
		t.Fatalf("GetCurrentUser waitlisted: %v", err)
	}
	if dto.AccessStatus != domain.AccessStatusWaitlisted {
		t.Fatalf("expected access_status=waitlisted, got %q", dto.AccessStatus)
	}

	raw, _ := json.Marshal(dto)
	var m map[string]any
	_ = json.Unmarshal(raw, &m)
	if _, hasActivatedAt := m["activated_at"]; hasActivatedAt {
		t.Fatalf("UserDTO JSON must NOT expose activated_at: %s", string(raw))
	}
	if m["access_status"] != "waitlisted" {
		t.Fatalf("expected JSON access_status=waitlisted, got %v", m["access_status"])
	}

	u.Activate(now.Add(time.Minute))
	dtoActive, err := svc.GetCurrentUser(context.Background(), u.ID())
	if err != nil {
		t.Fatalf("GetCurrentUser active: %v", err)
	}
	if dtoActive.AccessStatus != domain.AccessStatusActive {
		t.Fatalf("expected access_status=active, got %q", dtoActive.AccessStatus)
	}
}

func TestAuthService_RedeemInviteCode_ShortCircuitNormalizationAndErrors(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	repo := newMemAuthRepo()
	svc := NewService(repo, &fakeOAuthProvider{}, Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "super-secret-32-bytes-hmac-key!!",
	})

	// 1. Nil user -> ErrUnauthorized
	if _, err := svc.RedeemInviteCode(context.Background(), nil, "SPOT-2026-BETA"); !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for nil user, got %v", err)
	}

	// 2. Active user -> zero-lock short-circuit with 0 repo calls (even with bogus code)
	activeUser, _ := domain.NewUser("active@spotway.app", "Active", "", now)
	activeUser.Activate(now)
	res, err := svc.RedeemInviteCode(context.Background(), activeUser, "   ")
	if err != nil {
		t.Fatalf("expected active user short-circuit nil error, got %v", err)
	}
	if res.AccessStatus != domain.AccessStatusActive {
		t.Fatalf("expected access_status=active, got %q", res.AccessStatus)
	}
	if repo.redeemCalls != 0 {
		t.Fatalf("expected 0 repo calls on active short-circuit, got %d", repo.redeemCalls)
	}

	// 3. Waitlisted user with invalid format -> ErrInviteCodeInvalid with 0 repo calls
	waitUser, _ := domain.NewUser("wait@spotway.app", "Wait", "", now)
	repo.users[waitUser.ID()] = waitUser
	if _, err := svc.RedeemInviteCode(context.Background(), waitUser, "bad"); !errors.Is(err, domain.ErrInviteCodeInvalid) {
		t.Fatalf("expected ErrInviteCodeInvalid for short code, got %v", err)
	}
	if repo.redeemCalls != 0 {
		t.Fatalf("expected 0 repo calls for malformed code, got %d", repo.redeemCalls)
	}

	// 4. Repo returns ErrInviteCodeNotFound -> normalized to ErrInviteCodeInvalid (anti-enumeration)
	repo.redeemErr = domain.ErrInviteCodeNotFound
	if _, err := svc.RedeemInviteCode(context.Background(), waitUser, "  spot-2026-nope "); !errors.Is(err, domain.ErrInviteCodeInvalid) {
		t.Fatalf("expected ErrInviteCodeInvalid for NotFound, got %v", err)
	}
	if repo.lastRedeemCode != "SPOT-2026-NOPE" {
		t.Fatalf("expected normalized code SPOT-2026-NOPE, got %q", repo.lastRedeemCode)
	}

	// 5. Repo returns ErrInviteCodeUnavailable -> preserved
	repo.redeemErr = domain.ErrInviteCodeUnavailable
	if _, err := svc.RedeemInviteCode(context.Background(), waitUser, "spot-2026-full"); !errors.Is(err, domain.ErrInviteCodeUnavailable) {
		t.Fatalf("expected ErrInviteCodeUnavailable preserved, got %v", err)
	}

	// 6. Repo succeeds -> returns RedeemInviteResult{"access_status":"active"}
	repo.redeemErr = nil
	res, err = svc.RedeemInviteCode(context.Background(), waitUser, "  spot-2026-beta  ")
	if err != nil {
		t.Fatalf("expected redeem success, got %v", err)
	}
	if res.AccessStatus != domain.AccessStatusActive {
		t.Fatalf("expected access_status=active, got %q", res.AccessStatus)
	}
	raw, _ := json.Marshal(res)
	if string(raw) != `{"access_status":"active"}` {
		t.Fatalf("expected exact minimal JSON {\"access_status\":\"active\"}, got %s", string(raw))
	}
}

type memInviteAdminRepo struct {
	codes            map[string]*domain.InviteCode
	failConflicts    int
	createCalls      int
	lastFilter       domain.InviteCodeListFilter
	lastRevokedCodes []string
}

func newMemInviteAdminRepo() *memInviteAdminRepo {
	return &memInviteAdminRepo{codes: map[string]*domain.InviteCode{}}
}

func (m *memInviteAdminRepo) CreateInviteCodes(_ context.Context, codes []*domain.InviteCode) error {
	m.createCalls++
	if m.failConflicts > 0 {
		m.failConflicts--
		return domain.ErrInviteCodeConflict
	}
	for _, c := range codes {
		if _, exists := m.codes[c.Code()]; exists {
			return domain.ErrInviteCodeConflict
		}
	}
	for _, c := range codes {
		m.codes[c.Code()] = c
	}
	return nil
}

func (m *memInviteAdminRepo) ListInviteCodes(_ context.Context, filter domain.InviteCodeListFilter) ([]domain.InviteCodeSummary, error) {
	m.lastFilter = filter
	out := make([]domain.InviteCodeSummary, 0, len(m.codes))
	for _, c := range m.codes {
		out = append(out, domain.InviteCodeSummary{Code: c})
	}
	return out, nil
}

func (m *memInviteAdminRepo) RevokeInviteCode(_ context.Context, normalizedCode string) (*domain.InviteCode, error) {
	m.lastRevokedCodes = append(m.lastRevokedCodes, normalizedCode)
	c, ok := m.codes[normalizedCode]
	if !ok {
		return nil, domain.ErrInviteCodeNotFound
	}
	now := time.Now().UTC()
	return domain.RehydrateInviteCode(c.ID(), c.Code(), c.MaxUses(), c.UsedCount(), c.ExpiresAt(), &now, c.Note(), c.CreatedAt())
}

func TestInviteAdminService_CreateRetryBoundsListAndRevoke(t *testing.T) {
	repo := newMemInviteAdminRepo()
	svc := NewInviteAdminService(repo)

	// Invalid count bounds & custom code mutual exclusion
	if _, err := svc.CreateInviteCodes(context.Background(), CreateInviteCodesCommand{Count: 0, MaxUses: 1}); !errors.Is(err, domain.ErrInviteCodeInvalid) {
		t.Fatalf("expected ErrInviteCodeInvalid for count=0, got %v", err)
	}
	if _, err := svc.CreateInviteCodes(context.Background(), CreateInviteCodesCommand{Count: 1001, MaxUses: 1}); !errors.Is(err, domain.ErrInviteCodeInvalid) {
		t.Fatalf("expected ErrInviteCodeInvalid for count=1001, got %v", err)
	}
	if _, err := svc.CreateInviteCodes(context.Background(), CreateInviteCodesCommand{Count: 2, MaxUses: 1, CustomCode: "SPOT-CUSTOM"}); !errors.Is(err, domain.ErrInviteCodeInvalid) {
		t.Fatalf("expected ErrInviteCodeInvalid for custom code with count>1, got %v", err)
	}

	// Custom code with count=1 succeeds and normalizes
	custom, err := svc.CreateInviteCodes(context.Background(), CreateInviteCodesCommand{Count: 1, MaxUses: 5, CustomCode: "  spot-vip-01 ", Note: "vip"})
	if err != nil || len(custom) != 1 || custom[0].Code() != "SPOT-VIP-01" {
		t.Fatalf("custom code creation failed: codes=%v err=%v", custom, err)
	}

	// Random batch up to 1000 succeeds
	batch1000, err := svc.CreateInviteCodes(context.Background(), CreateInviteCodesCommand{Count: 1000, MaxUses: 1, Note: "big-batch"})
	if err != nil || len(batch1000) != 1000 {
		t.Fatalf("expected 1000 generated codes, got len=%d err=%v", len(batch1000), err)
	}

	// Conflict retry: succeeds when conflicts happen 5 times (within max 5 retries)
	repo.createCalls = 0
	repo.failConflicts = 5
	retried, err := svc.CreateInviteCodes(context.Background(), CreateInviteCodesCommand{Count: 3, MaxUses: 1})
	if err != nil || len(retried) != 3 {
		t.Fatalf("expected retry to succeed within 5 retries, got len=%d err=%v", len(retried), err)
	}
	if repo.createCalls != 6 {
		t.Fatalf("expected 1 initial + 5 retries = 6 calls, got %d", repo.createCalls)
	}

	// Conflict retry exhausted after 5 retries -> returns ErrInviteCodeConflict
	repo.createCalls = 0
	repo.failConflicts = 6
	if _, err := svc.CreateInviteCodes(context.Background(), CreateInviteCodesCommand{Count: 2, MaxUses: 1}); !errors.Is(err, domain.ErrInviteCodeConflict) {
		t.Fatalf("expected ErrInviteCodeConflict after retry exhaustion, got %v", err)
	}

	// List defaults limit to 50 and rejects >200 or unknown status
	if _, err := svc.ListInviteCodes(context.Background(), domain.InviteCodeListFilter{}); err != nil {
		t.Fatalf("ListInviteCodes default failed: %v", err)
	}
	if repo.lastFilter.Limit != 50 {
		t.Fatalf("expected default limit 50, got %d", repo.lastFilter.Limit)
	}
	if _, err := svc.ListInviteCodes(context.Background(), domain.InviteCodeListFilter{Limit: 201}); !errors.Is(err, domain.ErrInviteCodeInvalid) {
		t.Fatalf("expected ErrInviteCodeInvalid for limit=201, got %v", err)
	}
	if _, err := svc.ListInviteCodes(context.Background(), domain.InviteCodeListFilter{Status: "bogus"}); !errors.Is(err, domain.ErrInviteCodeInvalid) {
		t.Fatalf("expected ErrInviteCodeInvalid for unknown status, got %v", err)
	}

	// Revoke normalizes code
	rev, err := svc.RevokeInviteCode(context.Background(), "  spot-vip-01 ")
	if err != nil || rev.RevokedAt() == nil {
		t.Fatalf("RevokeInviteCode failed: rev=%v err=%v", rev, err)
	}
}

type fakeProviderWithBase struct {
	authBase string
	profile  domain.OAuthIdentityProfile
	err      error
}

func (f *fakeProviderWithBase) AuthorizeURL(state, redirectURI string) string {
	return f.authBase + "?state=" + state + "&redirect_uri=" + redirectURI
}

func (f *fakeProviderWithBase) ExchangeCode(_ context.Context, code, _ string) (string, error) {
	if code == "" {
		return "", errors.New("missing code")
	}
	return "tok_" + code, nil
}

func (f *fakeProviderWithBase) FetchUserProfile(_ context.Context, _ string) (domain.OAuthIdentityProfile, error) {
	if f.err != nil {
		return domain.OAuthIdentityProfile{}, f.err
	}
	return f.profile, nil
}

func TestAuthService_StartOAuthLogin_MultiProviderAndUnconfigured(t *testing.T) {
	ghEmail, _ := domain.NewEmail("linyu@spotway.app")
	giteeEmail, _ := domain.NewEmail("linyu@spotway.app")

	svc := NewServiceWithProviders(newMemAuthRepo(), map[string]domain.OAuthProviderClient{
		domain.ProviderGitHub: &fakeProviderWithBase{
			authBase: "https://github.com/login/oauth/authorize",
			profile:  domain.OAuthIdentityProfile{Provider: domain.ProviderGitHub, ProviderUserID: "1", VerifiedEmail: ghEmail},
		},
		domain.ProviderGitee: &fakeProviderWithBase{
			authBase: "https://gitee.com/oauth/authorize",
			profile:  domain.OAuthIdentityProfile{Provider: domain.ProviderGitee, ProviderUserID: "2", VerifiedEmail: giteeEmail},
		},
	}, Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "super-secret-32-bytes-hmac-key!!",
	})

	ghStart, err := svc.StartGitHubLogin("/")
	if err != nil {
		t.Fatalf("StartGitHubLogin failed: %v", err)
	}
	if ghStart.CallbackPath != "/api/v1/auth/github/callback" {
		t.Fatalf("expected github callback path, got %q", ghStart.CallbackPath)
	}
	if !strings.Contains(ghStart.AuthorizeURL, "redirect_uri=http://localhost:8080/api/v1/auth/github/callback") {
		t.Fatalf("unexpected github authorize URL: %s", ghStart.AuthorizeURL)
	}

	giteeStart, err := svc.StartGiteeLogin("/plan")
	if err != nil {
		t.Fatalf("StartGiteeLogin failed: %v", err)
	}
	if giteeStart.CallbackPath != "/api/v1/auth/gitee/callback" {
		t.Fatalf("expected gitee callback path, got %q", giteeStart.CallbackPath)
	}
	if !strings.Contains(giteeStart.AuthorizeURL, "https://gitee.com/oauth/authorize") ||
		!strings.Contains(giteeStart.AuthorizeURL, "redirect_uri=http://localhost:8080/api/v1/auth/gitee/callback") {
		t.Fatalf("unexpected gitee authorize URL: %s", giteeStart.AuthorizeURL)
	}

	// Unconfigured provider must fail with ErrOAuthProviderNotConfigured
	ghOnlySvc := NewServiceWithProviders(newMemAuthRepo(), map[string]domain.OAuthProviderClient{
		domain.ProviderGitHub: &fakeProviderWithBase{authBase: "https://github.com/login/oauth/authorize"},
	}, Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "super-secret-32-bytes-hmac-key!!",
	})
	if _, err := ghOnlySvc.StartOAuthLogin(domain.ProviderGitee, "/"); !errors.Is(err, domain.ErrOAuthProviderNotConfigured) {
		t.Fatalf("expected ErrOAuthProviderNotConfigured for unconfigured gitee, got %v", err)
	}
	if _, err := ghOnlySvc.StartOAuthLogin("unknown", "/"); !errors.Is(err, domain.ErrOAuthProviderNotConfigured) {
		t.Fatalf("expected ErrOAuthProviderNotConfigured for unknown provider, got %v", err)
	}
}

func TestAuthService_CompleteOAuthCallback_DualProvidersMixUpDefenseAndUnconfigured(t *testing.T) {
	now := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)
	email, _ := domain.NewEmail("linyu@spotway.app")
	repo := newMemAuthRepo()

	svc := NewServiceWithProviders(repo, map[string]domain.OAuthProviderClient{
		domain.ProviderGitHub: &fakeProviderWithBase{
			authBase: "https://github.com/login/oauth/authorize",
			profile: domain.OAuthIdentityProfile{
				Provider:       domain.ProviderGitHub,
				ProviderUserID: "gh-101",
				ProviderLogin:  "linyu-gh",
				DisplayName:    "林屿",
				VerifiedEmail:  email,
				AvatarURL:      "https://avatars.example/gh.png",
			},
		},
		domain.ProviderGitee: &fakeProviderWithBase{
			authBase: "https://gitee.com/oauth/authorize",
			profile: domain.OAuthIdentityProfile{
				Provider:       domain.ProviderGitee,
				ProviderUserID: "gitee-202",
				ProviderLogin:  "linyu-gitee",
				DisplayName:    "林屿 Gitee",
				VerifiedEmail:  email,
				AvatarURL:      "",
			},
		},
	}, Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "super-secret-32-bytes-hmac-key!!",
	})
	svc.now = func() time.Time { return now }

	ghStart, err := svc.StartGitHubLogin("/")
	if err != nil {
		t.Fatalf("StartGitHubLogin: %v", err)
	}
	giteeStart, err := svc.StartGiteeLogin("/schedule")
	if err != nil {
		t.Fatalf("StartGiteeLogin: %v", err)
	}

	// Cross-provider Mix-Up: GitHub state submitted to Gitee callback must fail
	if _, err := svc.CompleteGiteeCallback(context.Background(), "code1", ghStart.Nonce, ghStart.StateCookieValue); !errors.Is(err, domain.ErrInvalidOAuthState) {
		t.Fatalf("expected ErrInvalidOAuthState when replaying github state to gitee callback, got %v", err)
	}
	// Reverse Mix-Up: Gitee state submitted to GitHub callback must fail
	if _, err := svc.CompleteGitHubCallback(context.Background(), "code2", giteeStart.Nonce, giteeStart.StateCookieValue); !errors.Is(err, domain.ErrInvalidOAuthState) {
		t.Fatalf("expected ErrInvalidOAuthState when replaying gitee state to github callback, got %v", err)
	}

	// Valid GitHub callback succeeds
	ghRes, err := svc.CompleteGitHubCallback(context.Background(), "code1", ghStart.Nonce, ghStart.StateCookieValue)
	if err != nil {
		t.Fatalf("CompleteGitHubCallback failed: %v", err)
	}
	if ghRes.SessionToken == "" || ghRes.User.Email != "linyu@spotway.app" || ghRes.RedirectURL != "http://localhost:3000/" {
		t.Fatalf("unexpected github callback result: %+v", ghRes)
	}

	// Valid Gitee callback succeeds and preserves sanitized redirect path
	giteeRes, err := svc.CompleteGiteeCallback(context.Background(), "code2", giteeStart.Nonce, giteeStart.StateCookieValue)
	if err != nil {
		t.Fatalf("CompleteGiteeCallback failed: %v", err)
	}
	if giteeRes.SessionToken == "" || giteeRes.User.ID != ghRes.User.ID || giteeRes.RedirectURL != "http://localhost:3000/schedule" {
		t.Fatalf("unexpected gitee callback result: %+v", giteeRes)
	}

	// Unconfigured provider on CompleteOAuthCallback returns ErrOAuthProviderNotConfigured
	ghOnlySvc := NewServiceWithProviders(repo, map[string]domain.OAuthProviderClient{
		domain.ProviderGitHub: &fakeProviderWithBase{authBase: "https://github.com/login/oauth/authorize"},
	}, Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "super-secret-32-bytes-hmac-key!!",
	})
	if _, err := ghOnlySvc.CompleteOAuthCallback(context.Background(), domain.ProviderGitee, "code", giteeStart.Nonce, giteeStart.StateCookieValue); !errors.Is(err, domain.ErrOAuthProviderNotConfigured) {
		t.Fatalf("expected ErrOAuthProviderNotConfigured for unconfigured gitee callback, got %v", err)
	}

	// Profile provider mismatch returns ErrInvalidOAuthState
	mismatchSvc := NewServiceWithProviders(repo, map[string]domain.OAuthProviderClient{
		domain.ProviderGitee: &fakeProviderWithBase{
			authBase: "https://gitee.com/oauth/authorize",
			profile: domain.OAuthIdentityProfile{
				Provider:       domain.ProviderGitHub, // mismatched!
				ProviderUserID: "999",
				VerifiedEmail:  email,
			},
		},
	}, Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "super-secret-32-bytes-hmac-key!!",
	})
	mismatchSvc.now = func() time.Time { return now }
	mStart, err := mismatchSvc.StartGiteeLogin("/")
	if err != nil {
		t.Fatalf("StartGiteeLogin mismatch setup: %v", err)
	}
	if _, err := mismatchSvc.CompleteGiteeCallback(context.Background(), "code", mStart.Nonce, mStart.StateCookieValue); !errors.Is(err, domain.ErrInvalidOAuthState) {
		t.Fatalf("expected ErrInvalidOAuthState for profile.Provider mismatch, got %v", err)
	}
}
