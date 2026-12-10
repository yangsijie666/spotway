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

type memCLIAuthRepo struct {
	requests       map[string]*domain.CLIAuthRequest
	tokens         map[string]*domain.CLIToken
	users          map[uuid.UUID]*domain.User
	evictErr       error
	evictCalls     int
	findTokenErr   error
	touchErr       error
	touchDelay     time.Duration
	touchCalls     int
	lastTouchExp   *time.Time
	lastPurgeReqAt time.Time
	lastPurgeTokAt time.Time
	lastRevCutoff  time.Time
}

func newMemCLIAuthRepo() *memCLIAuthRepo {
	return &memCLIAuthRepo{
		requests: map[string]*domain.CLIAuthRequest{},
		tokens:   map[string]*domain.CLIToken{},
		users:    map[uuid.UUID]*domain.User{},
	}
}

func (m *memCLIAuthRepo) CreateCLIAuthRequest(_ context.Context, req *domain.CLIAuthRequest) error {
	m.requests[req.RequestTokenHash()] = req
	return nil
}

func (m *memCLIAuthRepo) FindCLIAuthRequestByTokenHash(_ context.Context, tokenHash string) (*domain.CLIAuthRequest, error) {
	req, ok := m.requests[tokenHash]
	if !ok {
		return nil, domain.ErrCLIAuthRequestNotFound
	}
	return req, nil
}

func (m *memCLIAuthRepo) ApproveCLIAuthRequest(_ context.Context, requestTokenHash string, userID uuid.UUID, authCodeHash string, authCodeExpiresAt, now time.Time) (domain.CLIAuthApprovalTarget, error) {
	req, ok := m.requests[requestTokenHash]
	if !ok {
		return domain.CLIAuthApprovalTarget{}, domain.ErrCLIAuthRequestNotFound
	}
	if req.PersistedStatus() != domain.CLIAuthRequestStatusPending {
		return domain.CLIAuthApprovalTarget{}, domain.ErrCLIAuthRequestAlreadyHandled
	}
	if !now.Before(req.ExpiresAt()) {
		return domain.CLIAuthApprovalTarget{}, domain.ErrCLIAuthRequestExpired
	}
	updated, err := domain.RehydrateCLIAuthRequest(
		req.ID(), req.RequestTokenHash(), req.UserCode(), req.DeviceName(),
		req.CallbackURL(), req.State(), req.CodeChallenge(),
		domain.CLIAuthRequestStatusApproved, &userID, authCodeHash, &authCodeExpiresAt,
		req.ExpiresAt(), req.CreatedAt(),
	)
	if err != nil {
		return domain.CLIAuthApprovalTarget{}, err
	}
	m.requests[requestTokenHash] = updated
	return domain.CLIAuthApprovalTarget{CallbackURL: req.CallbackURL(), State: req.State()}, nil
}

func (m *memCLIAuthRepo) DenyCLIAuthRequest(_ context.Context, requestTokenHash string, userID uuid.UUID, now time.Time) error {
	req, ok := m.requests[requestTokenHash]
	if !ok {
		return domain.ErrCLIAuthRequestNotFound
	}
	switch req.PersistedStatus() {
	case domain.CLIAuthRequestStatusDenied:
		return nil
	case domain.CLIAuthRequestStatusApproved, domain.CLIAuthRequestStatusConsumed:
		return domain.ErrCLIAuthRequestAlreadyHandled
	case domain.CLIAuthRequestStatusPending:
		if !now.Before(req.ExpiresAt()) {
			return nil
		}
		updated, err := domain.RehydrateCLIAuthRequest(
			req.ID(), req.RequestTokenHash(), req.UserCode(), req.DeviceName(),
			req.CallbackURL(), req.State(), req.CodeChallenge(),
			domain.CLIAuthRequestStatusDenied, &userID, "", nil,
			req.ExpiresAt(), req.CreatedAt(),
		)
		if err != nil {
			return err
		}
		m.requests[requestTokenHash] = updated
		return nil
	default:
		return domain.ErrCLIAuthRequestAlreadyHandled
	}
}

func (m *memCLIAuthRepo) ConsumeAuthCodeAndCreateToken(_ context.Context, params domain.ConsumeCLIAuthCodeParams) (*domain.CLIToken, *domain.User, error) {
	req, ok := m.requests[params.RequestTokenHash]
	if !ok || req.PersistedStatus() != domain.CLIAuthRequestStatusApproved {
		return nil, nil, domain.ErrCLIAuthGrantInvalid
	}
	if req.AuthCodeHash() != params.AuthCodeHash || req.CodeChallenge() != params.ExpectedCodeChallenge {
		return nil, nil, domain.ErrCLIAuthGrantInvalid
	}
	if req.AuthCodeExpiresAt() == nil || !params.Now.Before(*req.AuthCodeExpiresAt()) {
		return nil, nil, domain.ErrCLIAuthGrantInvalid
	}
	if req.HandledByUserID() == nil {
		return nil, nil, domain.ErrCLIAuthGrantInvalid
	}
	u, ok := m.users[*req.HandledByUserID()]
	if !ok || !u.IsActive() {
		return nil, nil, domain.ErrCLIAuthGrantInvalid
	}
	consumed, _ := domain.RehydrateCLIAuthRequest(
		req.ID(), req.RequestTokenHash(), req.UserCode(), req.DeviceName(),
		req.CallbackURL(), req.State(), req.CodeChallenge(),
		domain.CLIAuthRequestStatusConsumed, req.HandledByUserID(), req.AuthCodeHash(), req.AuthCodeExpiresAt(),
		req.ExpiresAt(), req.CreatedAt(),
	)
	m.requests[params.RequestTokenHash] = consumed

	tok, err := domain.RehydrateCLIToken(
		params.NewTokenID, u.ID(), params.NewTokenHash, req.DeviceName(),
		params.Now, params.ExpiresAt, nil, params.Now,
	)
	if err != nil {
		return nil, nil, err
	}
	m.tokens[params.NewTokenHash] = tok
	return tok, u, nil
}

func (m *memCLIAuthRepo) EvictExcessCLITokens(_ context.Context, _ uuid.UUID, _ int, _ time.Time) (int64, error) {
	m.evictCalls++
	if m.evictErr != nil {
		return 0, m.evictErr
	}
	return 0, nil
}

func (m *memCLIAuthRepo) FindActiveCLITokenByHash(_ context.Context, tokenHash string, now time.Time) (*domain.CLIToken, *domain.User, error) {
	if m.findTokenErr != nil {
		return nil, nil, m.findTokenErr
	}
	tok, ok := m.tokens[tokenHash]
	if !ok {
		return nil, nil, domain.ErrUnauthorized
	}
	if err := tok.ValidateAt(now); err != nil {
		return nil, nil, err
	}
	u, ok := m.users[tok.UserID()]
	if !ok || !u.IsActive() {
		return nil, nil, domain.ErrUnauthorized
	}
	return tok, u, nil
}

func (m *memCLIAuthRepo) TouchCLIToken(ctx context.Context, _ uuid.UUID, _ time.Time, newExpiresAt *time.Time) error {
	m.touchCalls++
	m.lastTouchExp = newExpiresAt
	if m.touchDelay > 0 {
		select {
		case <-time.After(m.touchDelay):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return m.touchErr
}

func (m *memCLIAuthRepo) ListActiveCLITokensByUser(_ context.Context, userID uuid.UUID, now time.Time, _ int) ([]*domain.CLIToken, error) {
	out := make([]*domain.CLIToken, 0)
	for _, tok := range m.tokens {
		if tok.UserID() == userID && tok.ValidateAt(now) == nil {
			out = append(out, tok)
		}
	}
	return out, nil
}

func (m *memCLIAuthRepo) RevokeCLIToken(_ context.Context, userID, tokenID uuid.UUID, revokedAt time.Time) error {
	for h, tok := range m.tokens {
		if tok.ID() == tokenID && tok.UserID() == userID {
			rev, _ := domain.RehydrateCLIToken(
				tok.ID(), tok.UserID(), tok.TokenHash(), tok.DeviceName(),
				tok.LastUsedAt(), tok.ExpiresAt(), &revokedAt, tok.CreatedAt(),
			)
			m.tokens[h] = rev
			return nil
		}
	}
	return domain.ErrCLISessionNotFound
}

func (m *memCLIAuthRepo) PurgeCLIAuthRequestsBatch(_ context.Context, cutoff time.Time, _ int) (int64, error) {
	m.lastPurgeReqAt = cutoff
	return 1, nil
}

func (m *memCLIAuthRepo) PurgeExpiredCLITokensBatch(_ context.Context, now, revokedCutoff time.Time, _ int) (int64, error) {
	m.lastPurgeTokAt = now
	m.lastRevCutoff = revokedCutoff
	return 2, nil
}

func TestCLIAuthService_StartAndGetRequestStatus(t *testing.T) {
	now := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)
	repo := newMemCLIAuthRepo()
	svc := NewCLIAuthService(repo, CLIConfig{FrontendBaseURL: "https://spotway.app/"})
	svc.now = func() time.Time { return now }

	// Reject non-S256 code_challenge_method
	_, err := svc.Start(context.Background(), StartCLIAuthInput{
		DeviceName:          "MacBook-Pro.local",
		CallbackURL:         "http://127.0.0.1:54321/callback",
		State:               "q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM",
		CodeChallenge:       "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
		CodeChallengeMethod: "plain",
	})
	if !errors.Is(err, domain.ErrCLIAuthRequestInvalid) {
		t.Fatalf("expected ErrCLIAuthRequestInvalid for plain method, got %v", err)
	}

	// Empty code_challenge_method defaults to S256
	started, err := svc.Start(context.Background(), StartCLIAuthInput{
		DeviceName:    "MacBook-Pro.local",
		CallbackURL:   "http://127.0.0.1:54321/callback",
		State:         "q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM",
		CodeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
	})
	if err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	if len(started.RequestID) != 32 {
		t.Fatalf("expected 192-bit base64url request_id (len 32), got %q (len %d)", started.RequestID, len(started.RequestID))
	}
	if !strings.HasPrefix(started.AuthorizeURL, "https://spotway.app/cli-auth?req=") {
		t.Fatalf("unexpected authorize_url: %q", started.AuthorizeURL)
	}
	if !started.ExpiresAt.Equal(now.Add(10 * time.Minute)) {
		t.Fatalf("unexpected expires_at: %v", started.ExpiresAt)
	}

	// Pending view returns relative expires_in_seconds and omits expires_at
	svc.now = func() time.Time { return now.Add(18 * time.Second) }
	view, err := svc.GetRequestStatus(context.Background(), started.RequestID)
	if err != nil {
		t.Fatalf("GetRequestStatus pending failed: %v", err)
	}
	if view.Status != "pending" || view.UserCode != started.UserCode || view.DeviceName != "MacBook-Pro.local" || view.CallbackHost != "127.0.0.1:54321" {
		t.Fatalf("unexpected pending view: %+v", view)
	}
	if view.ExpiresInSeconds == nil || *view.ExpiresInSeconds != 582 {
		t.Fatalf("expected expires_in_seconds=582, got %v", view.ExpiresInSeconds)
	}
	rawJSON, _ := json.Marshal(view)
	if strings.Contains(string(rawJSON), `"expires_at"`) {
		t.Fatalf("CLIAuthRequestView must NOT expose expires_at: %s", string(rawJSON))
	}

	// Expired pending omits sensitive fields
	svc.now = func() time.Time { return now.Add(11 * time.Minute) }
	expView, err := svc.GetRequestStatus(context.Background(), started.RequestID)
	if err != nil {
		t.Fatalf("GetRequestStatus expired failed: %v", err)
	}
	if expView.Status != "expired" || expView.UserCode != "" || expView.DeviceName != "" || expView.CallbackHost != "" || expView.ExpiresInSeconds != nil {
		t.Fatalf("expired view must omit sensitive fields, got %+v", expView)
	}
}

func TestCLIAuthService_ApproveDenyAndExchangeToken(t *testing.T) {
	const (
		rfcVerifier  = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
		rfcChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	)
	now := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)
	repo := newMemCLIAuthRepo()
	activeUser, _ := domain.NewUser("linyu@spotway.app", "林屿", "https://avatars.example/1.png", now)
	activeUser.Activate(now)
	repo.users[activeUser.ID()] = activeUser

	waitUser, _ := domain.NewUser("wait@spotway.app", "Wait", "", now)
	repo.users[waitUser.ID()] = waitUser

	svc := NewCLIAuthService(repo, CLIConfig{FrontendBaseURL: "https://spotway.app"})
	svc.now = func() time.Time { return now }

	started, err := svc.Start(context.Background(), StartCLIAuthInput{
		DeviceName:    "MacBook-Pro.local",
		CallbackURL:   "http://127.0.0.1:54321/callback",
		State:         "q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM",
		CodeChallenge: rfcChallenge,
	})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}

	// Waitlisted user forbidden
	if _, err := svc.Approve(context.Background(), waitUser, started.RequestID); !errors.Is(err, domain.ErrForbidden) {
		t.Fatalf("expected ErrForbidden for waitlisted approve, got %v", err)
	}

	// Approve returns loopback redirect_url with code & state
	approved, err := svc.Approve(context.Background(), activeUser, started.RequestID)
	if err != nil {
		t.Fatalf("Approve: %v", err)
	}
	if !strings.HasPrefix(approved.RedirectURL, "http://127.0.0.1:54321/callback?code=") ||
		!strings.Contains(approved.RedirectURL, "&state=q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM") {
		t.Fatalf("unexpected redirect_url: %q", approved.RedirectURL)
	}
	codePart := strings.TrimPrefix(approved.RedirectURL, "http://127.0.0.1:54321/callback?code=")
	rawCode, _, _ := strings.Cut(codePart, "&")

	// Approved request after 10m expiry still reports status="used" (terminal-first)
	svc.now = func() time.Time { return now.Add(20 * time.Minute) }
	usedView, err := svc.GetRequestStatus(context.Background(), started.RequestID)
	if err != nil || usedView.Status != "used" {
		t.Fatalf("expected status=used after approve+expiry, got (%+v, %v)", usedView, err)
	}

	// ExchangeToken fails with wrong verifier
	svc.now = func() time.Time { return now.Add(30 * time.Second) }
	if _, err := svc.ExchangeToken(context.Background(), ExchangeCLITokenInput{
		RequestID:    started.RequestID,
		Code:         rawCode,
		CodeVerifier: strings.Repeat("x", 43),
	}); !errors.Is(err, domain.ErrCLIAuthGrantInvalid) {
		t.Fatalf("expected ErrCLIAuthGrantInvalid for bad verifier, got %v", err)
	}

	// ExchangeToken succeeds even if best-effort eviction fails
	repo.evictErr = errors.New("lock timeout on old token")
	exchanged, err := svc.ExchangeToken(context.Background(), ExchangeCLITokenInput{
		RequestID:    started.RequestID,
		Code:         rawCode,
		CodeVerifier: rfcVerifier,
	})
	if err != nil {
		t.Fatalf("ExchangeToken must succeed despite eviction error, got %v", err)
	}
	if !strings.HasPrefix(exchanged.AccessToken, domain.CLITokenPrefix) {
		t.Fatalf("expected spw_ prefix token, got %q", exchanged.AccessToken)
	}
	if !exchanged.Session.IsCurrent || exchanged.Session.DeviceName != "MacBook-Pro.local" || exchanged.User.Email != "linyu@spotway.app" {
		t.Fatalf("unexpected exchanged payload: %+v", exchanged)
	}
	if repo.evictCalls != 1 {
		t.Fatalf("expected 1 best-effort eviction call, got %d", repo.evictCalls)
	}
	rawJSON, _ := json.Marshal(exchanged)
	var top map[string]any
	_ = json.Unmarshal(rawJSON, &top)
	if _, hasTopExp := top["expires_at"]; hasTopExp {
		t.Fatalf("ExchangeCLITokenResult must not have top-level expires_at: %s", string(rawJSON))
	}
	if _, hasTokenType := top["token_type"]; hasTokenType {
		t.Fatalf("ExchangeCLITokenResult must not have token_type: %s", string(rawJSON))
	}

	// Deny idempotent on pending, already denied, and expired pending
	started2, _ := svc.Start(context.Background(), StartCLIAuthInput{
		DeviceName:    "Linux-Box",
		CallbackURL:   "http://[::1]:54322/callback",
		State:         "a1b2c3d4e5f6g7h8i9j0",
		CodeChallenge: rfcChallenge,
	})
	if err := svc.Deny(context.Background(), activeUser, started2.RequestID); err != nil {
		t.Fatalf("Deny pending failed: %v", err)
	}
	if err := svc.Deny(context.Background(), activeUser, started2.RequestID); err != nil {
		t.Fatalf("Deny already-denied must be idempotent, got %v", err)
	}
	if err := svc.Deny(context.Background(), activeUser, started.RequestID); !errors.Is(err, domain.ErrCLIAuthRequestAlreadyHandled) {
		t.Fatalf("Deny consumed must return ErrCLIAuthRequestAlreadyHandled, got %v", err)
	}
}

func TestCLIAuthService_AuthenticateTokenSessionsAndPurge(t *testing.T) {
	now := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)
	repo := newMemCLIAuthRepo()
	user1, _ := domain.NewUser("u1@spotway.app", "U1", "", now)
	user1.Activate(now)
	user2, _ := domain.NewUser("u2@spotway.app", "U2", "", now)
	user2.Activate(now)
	repo.users[user1.ID()] = user1
	repo.users[user2.ID()] = user2

	rawTok := "spw_test_raw_token_0123456789abcdef"
	tok, _ := domain.NewCLIToken(user1.ID(), hashToken(rawTok), "MacBook-Pro.local", now)
	repo.tokens[tok.TokenHash()] = tok

	svc := NewCLIAuthService(repo, CLIConfig{FrontendBaseURL: "https://spotway.app"})
	svc.now = func() time.Time { return now.Add(30 * time.Minute) }

	// Reject non-spw prefix
	if _, _, err := svc.AuthenticateToken(context.Background(), "bad_prefix", false); !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for non-spw token, got %v", err)
	}

	// Within 1h -> no touch
	u, gotTok, err := svc.AuthenticateToken(context.Background(), rawTok, false)
	if err != nil || u.ID() != user1.ID() || gotTok.ID() != tok.ID() {
		t.Fatalf("AuthenticateToken <1h failed: %v", err)
	}
	if repo.touchCalls != 0 {
		t.Fatalf("expected 0 touch calls before 1h, got %d", repo.touchCalls)
	}

	// Past 1h with skipTouch=true -> no touch
	svc.now = func() time.Time { return now.Add(2 * time.Hour) }
	if _, _, err := svc.AuthenticateToken(context.Background(), rawTok, true); err != nil {
		t.Fatalf("AuthenticateToken skipTouch=true failed: %v", err)
	}
	if repo.touchCalls != 0 {
		t.Fatalf("expected 0 touch calls when skipTouch=true, got %d", repo.touchCalls)
	}

	// Past 1h with >= 83d remaining -> HOT-only touch (newExpiresAt == nil)
	if _, _, err := svc.AuthenticateToken(context.Background(), rawTok, false); err != nil {
		t.Fatalf("AuthenticateToken HOT touch failed: %v", err)
	}
	if repo.touchCalls != 1 || repo.lastTouchExp != nil {
		t.Fatalf("expected 1 HOT-only touch with nil newExpiresAt, got calls=%d exp=%v", repo.touchCalls, repo.lastTouchExp)
	}

	// Past 7d+1s (< 83d remaining) -> slide touch (newExpiresAt = now + 90d)
	slideNow := now.Add(7*24*time.Hour + time.Minute)
	svc.now = func() time.Time { return slideNow }
	if _, _, err := svc.AuthenticateToken(context.Background(), rawTok, false); err != nil {
		t.Fatalf("AuthenticateToken slide touch failed: %v", err)
	}
	if repo.touchCalls != 2 || repo.lastTouchExp == nil || !repo.lastTouchExp.Equal(slideNow.Add(domain.CLITokenTTL)) {
		t.Fatalf("expected slide touch to +90d, got calls=%d exp=%v", repo.touchCalls, repo.lastTouchExp)
	}

	// Touch error/200ms timeout degrades gracefully (still authenticates)
	repo.touchErr = errors.New("lock timeout")
	if _, _, err := svc.AuthenticateToken(context.Background(), rawTok, false); err != nil {
		t.Fatalf("touch error must degrade gracefully, got %v", err)
	}
	repo.touchErr = nil
	repo.touchDelay = 400 * time.Millisecond
	start := time.Now()
	if _, _, err := svc.AuthenticateToken(context.Background(), rawTok, false); err != nil {
		t.Fatalf("slow touch must time out at 200ms and still succeed, got %v", err)
	}
	if elapsed := time.Since(start); elapsed >= 380*time.Millisecond {
		t.Fatalf("expected ~200ms touch timeout, took %v", elapsed)
	}
	repo.touchDelay = 0

	// DB read error propagates untouched (for 500/10500)
	infraErr := errors.New("pgbouncer down")
	repo.findTokenErr = infraErr
	if _, _, err := svc.AuthenticateToken(context.Background(), rawTok, false); !errors.Is(err, infraErr) {
		t.Fatalf("expected infra error propagated, got %v", err)
	}
	repo.findTokenErr = nil

	// ListSessions marks is_current accurately for CLI vs browser (nil currentTokenID)
	curID := tok.ID()
	listCLI, err := svc.ListSessions(context.Background(), user1.ID(), &curID)
	if err != nil || len(listCLI) != 1 || !listCLI[0].IsCurrent {
		t.Fatalf("ListSessions CLI expected 1 current session, got (%+v, %v)", listCLI, err)
	}
	listBrowser, err := svc.ListSessions(context.Background(), user1.ID(), nil)
	if err != nil || len(listBrowser) != 1 || listBrowser[0].IsCurrent {
		t.Fatalf("ListSessions browser expected is_current=false, got (%+v, %v)", listBrowser, err)
	}

	// Cross-user revoke fails with ErrCLISessionNotFound; owner revoke succeeds
	if err := svc.RevokeSession(context.Background(), user2.ID(), tok.ID()); !errors.Is(err, domain.ErrCLISessionNotFound) {
		t.Fatalf("expected ErrCLISessionNotFound for cross-user revoke, got %v", err)
	}
	if err := svc.RevokeSession(context.Background(), user1.ID(), tok.ID()); err != nil {
		t.Fatalf("owner RevokeSession failed: %v", err)
	}

	// Purge methods pass exact 1h retention and 1h revoke grace cutoffs
	purgeNow := time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return purgeNow }
	if n, err := svc.PurgeCLIAuthRequestsBatch(context.Background(), 1000); err != nil || n != 1 || !repo.lastPurgeReqAt.Equal(purgeNow.Add(-time.Hour)) {
		t.Fatalf("PurgeCLIAuthRequestsBatch = (%d, %v, cutoff=%v)", n, err, repo.lastPurgeReqAt)
	}
	if n, err := svc.PurgeExpiredCLITokensBatch(context.Background(), 1000); err != nil || n != 2 || !repo.lastPurgeTokAt.Equal(purgeNow) || !repo.lastRevCutoff.Equal(purgeNow.Add(-time.Hour)) {
		t.Fatalf("PurgeExpiredCLITokensBatch = (%d, %v, now=%v, rev=%v)", n, err, repo.lastPurgeTokAt, repo.lastRevCutoff)
	}
}


