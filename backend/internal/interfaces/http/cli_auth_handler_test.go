package http

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	appauth "github.com/yangsijie666/spotway/backend/internal/application/auth"
	domainAuth "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

func TestWriteDomainError_CLIAuthErrorMappings(t *testing.T) {
	cases := []struct {
		name       string
		err        error
		wantStatus int
		wantCode   int
	}{
		{"invalid_request", domainAuth.ErrCLIAuthRequestInvalid, http.StatusBadRequest, 10001},
		{"browser_session_required", domainAuth.ErrBrowserSessionRequired, http.StatusForbidden, 20003},
		{"request_not_found_reuses_30001", domainAuth.ErrCLIAuthRequestNotFound, http.StatusNotFound, 30001},
		{"session_not_found_reuses_30001", domainAuth.ErrCLISessionNotFound, http.StatusNotFound, 30001},
		{"request_expired_20009", domainAuth.ErrCLIAuthRequestExpired, http.StatusGone, 20009},
		{"request_already_handled_20010", domainAuth.ErrCLIAuthRequestAlreadyHandled, http.StatusConflict, 20010},
		{"grant_invalid_20011", domainAuth.ErrCLIAuthGrantInvalid, http.StatusBadRequest, 20011},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			writeDomainError(rec, tc.err)
			if rec.Code != tc.wantStatus {
				t.Fatalf("HTTP status = %d, want %d (body=%s)", rec.Code, tc.wantStatus, rec.Body.String())
			}
			var body apiResponse
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatalf("unmarshal: %v", err)
			}
			if body.Code != tc.wantCode {
				t.Fatalf("code = %d, want %d", body.Code, tc.wantCode)
			}
			if body.Msg == "" || body.Data != nil {
				t.Fatalf("expected non-empty msg and null data, got msg=%q data=%v", body.Msg, body.Data)
			}
		})
	}
}

func TestShardedRateLimiter_BoundedCapacityAndIPv6Slash64(t *testing.T) {
	lim := NewShardedRateLimiter(10)
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)

	// Inject > 20,000 distinct IPs -> total buckets MUST remain <= 16,384
	for i := 0; i < 20500; i++ {
		key := fmt.Sprintf("10.%d.%d.%d", (i>>16)&255, (i>>8)&255, i&255)
		_ = lim.Allow(key, now)
	}
	if total := lim.TotalBuckets(); total > 16384 {
		t.Fatalf("ShardedRateLimiter exceeded hard cap: got %d buckets, max 16384", total)
	}

	// IPv6 /64 normalization: two hosts in same /64 share one bucket
	r1 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/start", nil)
	r1.RemoteAddr = "[2001:db8:abcd:12::1]:50000"
	r2 := httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/start", nil)
	r2.RemoteAddr = "[2001:db8:abcd:12:ffff:ffff:ffff:9999]:50001"
	ip1 := extractClientIP(r1, false)
	ip2 := extractClientIP(r2, false)
	if ip1 != "2001:db8:abcd:12::/64" || ip1 != ip2 {
		t.Fatalf("expected IPv6 /64 merge, got ip1=%q ip2=%q", ip1, ip2)
	}

	// extractClientIP priority when trustEdgeHeaders=true: X-Edge-Client-IP > CF-Connecting-IP > RemoteAddr
	rEdge := httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/start", nil)
	rEdge.RemoteAddr = "10.0.0.1:1234"
	rEdge.Header.Set("CF-Connecting-IP", "198.51.100.2")
	rEdge.Header.Set("X-Edge-Client-IP", "203.0.113.7")
	if got := extractClientIP(rEdge, true); got != "203.0.113.7" {
		t.Fatalf("expected X-Edge-Client-IP priority, got %q", got)
	}
	if got := extractClientIP(rEdge, false); got != "10.0.0.1" {
		t.Fatalf("untrusted edge mode must use RemoteAddr, got %q", got)
	}
	rEdge.Header.Del("X-Edge-Client-IP")
	if got := extractClientIP(rEdge, true); got != "198.51.100.2" {
		t.Fatalf("expected CF-Connecting-IP fallback, got %q", got)
	}
}

func TestWithGlobalRateLimit_EnforcesReplicaCircuitBreaker(t *testing.T) {
	mw := WithGlobalRateLimit(3)
	h := mw(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	}))

	for i := 0; i < 3; i++ {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/start", nil)
		req.RemoteAddr = fmt.Sprintf("203.0.113.%d:4444", i+1)
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("req %d expected 200, got %d", i+1, rec.Code)
		}
	}

	// 4th request from a brand new IP must still be blocked with 429 / 10002
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/start", nil)
	req.RemoteAddr = "203.0.113.99:4444"
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 on global limit breach, got %d", rec.Code)
	}
	var body apiResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if body.Code != CodeRateLimited {
		t.Fatalf("expected code %d, got %d", CodeRateLimited, body.Code)
	}
}

type fakeCLIAuthRepo struct {
	requests     map[string]*domainAuth.CLIAuthRequest
	tokens       map[string]*domainAuth.CLIToken
	users        map[uuid.UUID]*domainAuth.User
	touchCalls   int
	findTokenErr error
}

func newFakeCLIAuthRepo() *fakeCLIAuthRepo {
	return &fakeCLIAuthRepo{
		requests: map[string]*domainAuth.CLIAuthRequest{},
		tokens:   map[string]*domainAuth.CLIToken{},
		users:    map[uuid.UUID]*domainAuth.User{},
	}
}

func (f *fakeCLIAuthRepo) CreateCLIAuthRequest(_ context.Context, req *domainAuth.CLIAuthRequest) error {
	f.requests[req.RequestTokenHash()] = req
	return nil
}

func (f *fakeCLIAuthRepo) FindCLIAuthRequestByTokenHash(_ context.Context, tokenHash string) (*domainAuth.CLIAuthRequest, error) {
	req, ok := f.requests[tokenHash]
	if !ok {
		return nil, domainAuth.ErrCLIAuthRequestNotFound
	}
	return req, nil
}

func (f *fakeCLIAuthRepo) ApproveCLIAuthRequest(_ context.Context, requestTokenHash string, userID uuid.UUID, authCodeHash string, authCodeExpiresAt, now time.Time) (domainAuth.CLIAuthApprovalTarget, error) {
	req, ok := f.requests[requestTokenHash]
	if !ok {
		return domainAuth.CLIAuthApprovalTarget{}, domainAuth.ErrCLIAuthRequestNotFound
	}
	if req.PersistedStatus() != domainAuth.CLIAuthRequestStatusPending {
		return domainAuth.CLIAuthApprovalTarget{}, domainAuth.ErrCLIAuthRequestAlreadyHandled
	}
	if !now.Before(req.ExpiresAt()) {
		return domainAuth.CLIAuthApprovalTarget{}, domainAuth.ErrCLIAuthRequestExpired
	}
	upd, _ := domainAuth.RehydrateCLIAuthRequest(
		req.ID(), req.RequestTokenHash(), req.UserCode(), req.DeviceName(),
		req.CallbackURL(), req.State(), req.CodeChallenge(),
		domainAuth.CLIAuthRequestStatusApproved, &userID, authCodeHash, &authCodeExpiresAt,
		req.ExpiresAt(), req.CreatedAt(),
	)
	f.requests[requestTokenHash] = upd
	return domainAuth.CLIAuthApprovalTarget{CallbackURL: req.CallbackURL(), State: req.State()}, nil
}

func (f *fakeCLIAuthRepo) DenyCLIAuthRequest(_ context.Context, requestTokenHash string, userID uuid.UUID, now time.Time) error {
	req, ok := f.requests[requestTokenHash]
	if !ok {
		return domainAuth.ErrCLIAuthRequestNotFound
	}
	if req.PersistedStatus() == domainAuth.CLIAuthRequestStatusDenied {
		return nil
	}
	if req.PersistedStatus() != domainAuth.CLIAuthRequestStatusPending {
		return domainAuth.ErrCLIAuthRequestAlreadyHandled
	}
	if !now.Before(req.ExpiresAt()) {
		return nil
	}
	upd, _ := domainAuth.RehydrateCLIAuthRequest(
		req.ID(), req.RequestTokenHash(), req.UserCode(), req.DeviceName(),
		req.CallbackURL(), req.State(), req.CodeChallenge(),
		domainAuth.CLIAuthRequestStatusDenied, &userID, "", nil,
		req.ExpiresAt(), req.CreatedAt(),
	)
	f.requests[requestTokenHash] = upd
	return nil
}

func (f *fakeCLIAuthRepo) ConsumeAuthCodeAndCreateToken(_ context.Context, params domainAuth.ConsumeCLIAuthCodeParams) (*domainAuth.CLIToken, *domainAuth.User, error) {
	req, ok := f.requests[params.RequestTokenHash]
	if !ok || req.PersistedStatus() != domainAuth.CLIAuthRequestStatusApproved ||
		req.AuthCodeHash() != params.AuthCodeHash || req.CodeChallenge() != params.ExpectedCodeChallenge {
		return nil, nil, domainAuth.ErrCLIAuthGrantInvalid
	}
	u := f.users[*req.HandledByUserID()]
	if u == nil || !u.IsActive() {
		return nil, nil, domainAuth.ErrCLIAuthGrantInvalid
	}
	upd, _ := domainAuth.RehydrateCLIAuthRequest(
		req.ID(), req.RequestTokenHash(), req.UserCode(), req.DeviceName(),
		req.CallbackURL(), req.State(), req.CodeChallenge(),
		domainAuth.CLIAuthRequestStatusConsumed, req.HandledByUserID(), req.AuthCodeHash(), req.AuthCodeExpiresAt(),
		req.ExpiresAt(), req.CreatedAt(),
	)
	f.requests[params.RequestTokenHash] = upd
	// Seed last_used_at 2h in the past so RequireSession would trigger Touch unless NoTouch is used
	tok, _ := domainAuth.RehydrateCLIToken(
		params.NewTokenID, u.ID(), params.NewTokenHash, req.DeviceName(),
		params.Now.Add(-2*time.Hour), params.ExpiresAt, nil, params.Now,
	)
	f.tokens[params.NewTokenHash] = tok
	return tok, u, nil
}

func (f *fakeCLIAuthRepo) EvictExcessCLITokens(_ context.Context, _ uuid.UUID, _ int, _ time.Time) (int64, error) {
	return 0, nil
}

func (f *fakeCLIAuthRepo) FindActiveCLITokenByHash(_ context.Context, tokenHash string, now time.Time) (*domainAuth.CLIToken, *domainAuth.User, error) {
	if f.findTokenErr != nil {
		return nil, nil, f.findTokenErr
	}
	tok, ok := f.tokens[tokenHash]
	if !ok || tok.ValidateAt(now) != nil {
		return nil, nil, domainAuth.ErrUnauthorized
	}
	return tok, f.users[tok.UserID()], nil
}

func (f *fakeCLIAuthRepo) TouchCLIToken(_ context.Context, _ uuid.UUID, _ time.Time, _ *time.Time) error {
	f.touchCalls++
	return nil
}

func (f *fakeCLIAuthRepo) ListActiveCLITokensByUser(_ context.Context, userID uuid.UUID, now time.Time, _ int) ([]*domainAuth.CLIToken, error) {
	out := make([]*domainAuth.CLIToken, 0)
	for _, tok := range f.tokens {
		if tok.UserID() == userID && tok.ValidateAt(now) == nil {
			out = append(out, tok)
		}
	}
	return out, nil
}

func (f *fakeCLIAuthRepo) RevokeCLIToken(_ context.Context, userID, tokenID uuid.UUID, revokedAt time.Time) error {
	for h, tok := range f.tokens {
		if tok.ID() == tokenID && tok.UserID() == userID {
			rev, _ := domainAuth.RehydrateCLIToken(tok.ID(), tok.UserID(), tok.TokenHash(), tok.DeviceName(), tok.LastUsedAt(), tok.ExpiresAt(), &revokedAt, tok.CreatedAt())
			f.tokens[h] = rev
			return nil
		}
	}
	return domainAuth.ErrCLISessionNotFound
}

func (f *fakeCLIAuthRepo) PurgeCLIAuthRequestsBatch(_ context.Context, _ time.Time, _ int) (int64, error) {
	return 0, nil
}

func (f *fakeCLIAuthRepo) PurgeExpiredCLITokensBatch(_ context.Context, _, _ time.Time, _ int) (int64, error) {
	return 0, nil
}

func hashRawForTest(raw string) string {
	s := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(s[:])
}

func TestCLIAuthRoutes_SecurityBoundariesDualChannelAndNoTouch(t *testing.T) {
	const (
		rfcVerifier   = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
		rfcChallenge  = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
		allowedOrigin = "https://spotway.app"
	)

	now := time.Now().UTC()
	activeUser, _ := domainAuth.NewUser("active@spotway.app", "林屿", "", now)
	activeUser.Activate(now)
	waitUser, _ := domainAuth.NewUser("wait@spotway.app", "Waiter", "", now)

	authRepo := &inMemoryAuthRepo{
		users:    map[uuid.UUID]*domainAuth.User{},
		sessions: map[string]*domainAuth.Session{},
	}
	authRepo.users[activeUser.ID()] = activeUser
	authRepo.users[waitUser.ID()] = waitUser

	activeCookie := "browser_active_token"
	activeSess, _ := domainAuth.NewSession(activeUser.ID(), hashRawForTest(activeCookie), now)
	authRepo.sessions[activeSess.TokenHash()] = activeSess

	waitCookie := "browser_wait_token"
	waitSess, _ := domainAuth.NewSession(waitUser.ID(), hashRawForTest(waitCookie), now)
	authRepo.sessions[waitSess.TokenHash()] = waitSess

	cliRepo := newFakeCLIAuthRepo()
	cliRepo.users[activeUser.ID()] = activeUser
	cliRepo.users[waitUser.ID()] = waitUser

	authSvc := appauth.NewService(authRepo, nil, appauth.Config{
		AppBaseURL:       "https://spotway.app",
		FrontendBaseURL:  allowedOrigin,
		OAuthStateSecret: "test-oauth-state-secret-32-bytes!",
	})
	cliSvc := appauth.NewCLIAuthService(cliRepo, appauth.CLIConfig{FrontendBaseURL: allowedOrigin})
	handler := NewAuthHandler(authSvc, false).WithCLIAuth(cliSvc)
	router := NewRouter(RouterDeps{
		Auth:          handler,
		AllowedOrigin: allowedOrigin,
	})

	// 1. POST /start succeeds with 201 and optional code_challenge_method
	startBody := `{"device_name":"MacBook-Pro.local","callback_url":"http://127.0.0.1:54321/callback","state":"q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM","code_challenge":"` + rfcChallenge + `"}`
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/start", strings.NewReader(startBody)))
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /start status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
	}
	var startEnv struct {
		Code int                        `json:"code"`
		Data appauth.StartCLIAuthResult `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &startEnv)
	reqID := startEnv.Data.RequestID

	// 2. Waitlisted browser user hitting GET /requests/{id} gets 403/20005
	reqWait := httptest.NewRequest(http.MethodGet, "/api/v1/auth/cli/requests/"+reqID, nil)
	reqWait.AddCookie(&http.Cookie{Name: SessionCookieName, Value: waitCookie})
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, reqWait)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("waitlisted GET /requests status = %d, want 403", rec.Code)
	}
	var errEnv apiResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &errEnv)
	if errEnv.Code != CodeInviteRequired {
		t.Fatalf("waitlisted code = %d, want %d", errEnv.Code, CodeInviteRequired)
	}

	// 3. RequireSameOrigin rejects missing Origin, wrong Origin, and cross-site on /approve
	for _, tc := range []struct {
		name         string
		origin       string
		secFetchSite string
	}{
		{"empty_origin", "", "same-origin"},
		{"wrong_origin", "https://evil.example", "same-origin"},
		{"cross_site", allowedOrigin, "cross-site"},
	} {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/requests/"+reqID+"/approve", nil)
		req.AddCookie(&http.Cookie{Name: SessionCookieName, Value: activeCookie})
		if tc.origin != "" {
			req.Header.Set("Origin", tc.origin)
		}
		if tc.secFetchSite != "" {
			req.Header.Set("Sec-Fetch-Site", tc.secFetchSite)
		}
		rec = httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("RequireSameOrigin(%s) status = %d, want 403", tc.name, rec.Code)
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &errEnv)
		if errEnv.Code != CodeForbidden {
			t.Fatalf("RequireSameOrigin(%s) code = %d, want 20003", tc.name, errEnv.Code)
		}
	}

	// 4. Valid browser approve returns redirect_url with code
	reqApprove := httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/requests/"+reqID+"/approve", nil)
	reqApprove.AddCookie(&http.Cookie{Name: SessionCookieName, Value: activeCookie})
	reqApprove.Header.Set("Origin", allowedOrigin)
	reqApprove.Header.Set("Sec-Fetch-Site", "same-origin")
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, reqApprove)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /approve status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	var appEnv struct {
		Data appauth.ApproveCLIAuthResult `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &appEnv)
	codePart := strings.TrimPrefix(appEnv.Data.RedirectURL, "http://127.0.0.1:54321/callback?code=")
	authCode, _, _ := strings.Cut(codePart, "&")

	// 5. POST /token exchanges code + verifier for spw_ token
	tokPayload, _ := json.Marshal(map[string]string{
		"request_id":    reqID,
		"code":          authCode,
		"code_verifier": rfcVerifier,
	})
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/token", bytes.NewReader(tokPayload)))
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /token status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	var tokEnv struct {
		Data appauth.ExchangeCLITokenResult `json:"data"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &tokEnv)
	bearer := tokEnv.Data.AccessToken
	sessionID := tokEnv.Data.Session.ID

	// 6. Invalid Authorization header MUST NOT fall back to valid browser Cookie
	reqNoFallback := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	reqNoFallback.Header.Set("Authorization", "Bearer spw_invalid_bogus")
	reqNoFallback.AddCookie(&http.Cookie{Name: SessionCookieName, Value: activeCookie})
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, reqNoFallback)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("invalid Bearer with valid Cookie must return 401, got %d", rec.Code)
	}

	// 7. DB error during Bearer lookup propagates 500/10500 (never 401)
	cliRepo.findTokenErr = errors.New("pg down")
	reqDBErr := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	reqDBErr.Header.Set("Authorization", "Bearer "+bearer)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, reqDBErr)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("DB failure on Bearer must return 500, got %d", rec.Code)
	}
	cliRepo.findTokenErr = nil

	// 8. CLI Bearer rejected by RequireBrowserSession on GET /requests/{id}, /approve, /deny (403/20003)
	for _, ep := range []struct{ method, path string }{
		{http.MethodGet, "/api/v1/auth/cli/requests/" + reqID},
		{http.MethodPost, "/api/v1/auth/cli/requests/" + reqID + "/approve"},
		{http.MethodPost, "/api/v1/auth/cli/requests/" + reqID + "/deny"},
	} {
		req := httptest.NewRequest(ep.method, ep.path, nil)
		req.Header.Set("Authorization", "Bearer "+bearer)
		req.Header.Set("Origin", allowedOrigin)
		rec = httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("RequireBrowserSession(%s %s) status = %d, want 403", ep.method, ep.path, rec.Code)
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &errEnv)
		if errEnv.Code != CodeForbidden {
			t.Fatalf("RequireBrowserSession(%s %s) code = %d, want 20003", ep.method, ep.path, errEnv.Code)
		}
	}

	// 9. DELETE /sessions/{id} uses RequireSessionNoTouch -> zero TouchCLIToken calls
	cliRepo.touchCalls = 0
	reqDel := httptest.NewRequest(http.MethodDelete, "/api/v1/auth/cli/sessions/"+sessionID, nil)
	reqDel.Header.Set("Authorization", "Bearer "+bearer)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, reqDel)
	if rec.Code != http.StatusOK {
		t.Fatalf("DELETE /sessions status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	if cliRepo.touchCalls != 0 {
		t.Fatalf("DELETE /sessions must skip TouchCLIToken, got %d touch calls", cliRepo.touchCalls)
	}

	// 10. Issue a second CLI token and verify POST /api/v1/auth/logout with Bearer skips Touch, revokes token, and sends NO Set-Cookie
	tok2Raw := "spw_second_token_for_logout_test"
	tok2ID := uuid.New()
	tok2, _ := domainAuth.RehydrateCLIToken(tok2ID, activeUser.ID(), hashRawForTest(tok2Raw), "Box2", now.Add(-2*time.Hour), now.Add(domainAuth.CLITokenTTL), nil, now)
	cliRepo.tokens[tok2.TokenHash()] = tok2

	cliRepo.touchCalls = 0
	reqLogout := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", nil)
	reqLogout.Header.Set("Authorization", "Bearer "+tok2Raw)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, reqLogout)
	if rec.Code != http.StatusOK {
		t.Fatalf("Bearer POST /logout status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	if cliRepo.touchCalls != 0 {
		t.Fatalf("POST /logout must skip TouchCLIToken, got %d touch calls", cliRepo.touchCalls)
	}
	if setCookie := rec.Header().Get("Set-Cookie"); setCookie != "" {
		t.Fatalf("Bearer POST /logout must NOT emit Set-Cookie, got %q", setCookie)
	}
	// Subsequent request with logged-out Bearer returns 401/20001
	reqAfterLogout := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	reqAfterLogout.Header.Set("Authorization", "Bearer "+tok2Raw)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, reqAfterLogout)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("logged-out Bearer must return 401, got %d", rec.Code)
	}
}

func TestCLIStartRateLimit_SingleIPCannotExhaustGlobalQuota(t *testing.T) {
	const rfcChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	const allowedOrigin = "https://spotway.app"

	authRepo := &inMemoryAuthRepo{
		users:    map[uuid.UUID]*domainAuth.User{},
		sessions: map[string]*domainAuth.Session{},
	}
	cliRepo := newFakeCLIAuthRepo()
	authSvc := appauth.NewService(authRepo, nil, appauth.Config{
		AppBaseURL:       allowedOrigin,
		FrontendBaseURL:  allowedOrigin,
		OAuthStateSecret: "test-oauth-state-secret-32-bytes!",
	})
	cliSvc := appauth.NewCLIAuthService(cliRepo, appauth.CLIConfig{FrontendBaseURL: allowedOrigin})
	handler := NewAuthHandler(authSvc, false).WithCLIAuth(cliSvc)
	router := NewRouter(RouterDeps{
		Auth:          handler,
		AllowedOrigin: allowedOrigin,
	})

	startBody := `{"device_name":"MacBook-Pro.local","callback_url":"http://127.0.0.1:54321/callback","state":"q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM","code_challenge":"` + rfcChallenge + `"}`

	// Single attacker IP sends 150 requests (> global 120/min budget).
	// Outer per-IP limiter (10/min) must reject requests 11..150 BEFORE deducting global tokens.
	for i := 0; i < 150; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/start", strings.NewReader(startBody))
		req.RemoteAddr = "198.51.100.10:40000"
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if i < 10 {
			if rec.Code != http.StatusCreated {
				t.Fatalf("attacker req %d expected 201, got %d (body=%s)", i+1, rec.Code, rec.Body.String())
			}
		} else if rec.Code != http.StatusTooManyRequests {
			t.Fatalf("attacker req %d expected 429, got %d", i+1, rec.Code)
		}
	}

	// Honest user from a different IP must still succeed (global bucket only spent 10/120).
	honestReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/start", strings.NewReader(startBody))
	honestReq.RemoteAddr = "203.0.113.20:50000"
	honestRec := httptest.NewRecorder()
	router.ServeHTTP(honestRec, honestReq)
	if honestRec.Code != http.StatusCreated {
		t.Fatalf("honest IP after single-IP flood expected 201, got %d (body=%s)", honestRec.Code, honestRec.Body.String())
	}

	// Distributed flood across 11 more distinct IPs (10+1+109 = 120 total) reaches the inner 120/min global cap.
	for ipIdx := 0; ipIdx < 11; ipIdx++ {
		limit := 10
		if ipIdx == 10 {
			limit = 9 // 10 (attacker) + 1 (honest) + 10*10 + 9 = 120
		}
		for n := 0; n < limit; n++ {
			req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/start", strings.NewReader(startBody))
			req.RemoteAddr = fmt.Sprintf("203.0.114.%d:50000", ipIdx+1)
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != http.StatusCreated {
				t.Fatalf("distributed ip=%d req=%d expected 201, got %d", ipIdx, n+1, rec.Code)
			}
		}
	}

	// 121st overall admitted request from a brand-new IP must trip the inner global circuit breaker (429).
	overCapReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/start", strings.NewReader(startBody))
	overCapReq.RemoteAddr = "203.0.115.1:50000"
	overCapRec := httptest.NewRecorder()
	router.ServeHTTP(overCapRec, overCapReq)
	if overCapRec.Code != http.StatusTooManyRequests {
		t.Fatalf("121st global request expected 429, got %d", overCapRec.Code)
	}
}


