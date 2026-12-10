package http

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	appauth "github.com/yangsijie666/spotway/backend/internal/application/auth"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

type stubOAuthProvider struct {
	profile domain.OAuthIdentityProfile
	err     error
}

func (s *stubOAuthProvider) AuthorizeURL(state, redirectURI string) string {
	return "https://github.com/login/oauth/authorize?client_id=cid&state=" + url.QueryEscape(state) + "&redirect_uri=" + url.QueryEscape(redirectURI)
}
func (s *stubOAuthProvider) ExchangeCode(_ context.Context, _, _ string) (string, error) {
	return "gho_tok", nil
}
func (s *stubOAuthProvider) FetchUserProfile(_ context.Context, _ string) (domain.OAuthIdentityProfile, error) {
	if s.err != nil {
		return domain.OAuthIdentityProfile{}, s.err
	}
	return s.profile, nil
}

type inMemoryAuthRepo struct {
	users          map[uuid.UUID]*domain.User
	sessions       map[string]*domain.Session
	findSessionErr error
	redeemErr      error
}

func (r *inMemoryAuthRepo) UpsertUserByOAuthIdentityWithDefaultTrip(_ context.Context, p domain.OAuthIdentityProfile, now time.Time) (*domain.User, error) {
	u, err := domain.NewUser(p.VerifiedEmail.String(), p.DisplayName, p.AvatarURL, now)
	if err != nil {
		return nil, err
	}
	r.users[u.ID()] = u
	return u, nil
}
func (r *inMemoryAuthRepo) FindUserByID(_ context.Context, id uuid.UUID) (*domain.User, error) {
	u, ok := r.users[id]
	if !ok {
		return nil, domain.ErrUserNotFound
	}
	return u, nil
}
func (r *inMemoryAuthRepo) CreateSession(_ context.Context, s *domain.Session) error {
	r.sessions[s.TokenHash()] = s
	return nil
}
func (r *inMemoryAuthRepo) FindActiveSessionByTokenHash(_ context.Context, h string, now time.Time) (*domain.Session, *domain.User, error) {
	if r.findSessionErr != nil {
		return nil, nil, r.findSessionErr
	}
	s, ok := r.sessions[h]
	if !ok || s.ValidateAt(now) != nil {
		return nil, nil, domain.ErrUnauthorized
	}
	return s, r.users[s.UserID()], nil
}
func (r *inMemoryAuthRepo) RevokeSessionByTokenHash(_ context.Context, h string, at time.Time) error {
	if s, ok := r.sessions[h]; ok {
		s.Revoke(at)
	}
	return nil
}
func (r *inMemoryAuthRepo) PurgeExpiredSessionsBatch(_ context.Context, _ time.Time, _ int) (int64, error) {
	return 0, nil
}
func (r *inMemoryAuthRepo) RedeemInviteCode(_ context.Context, userID uuid.UUID, _ string) error {
	if r.redeemErr != nil {
		return r.redeemErr
	}
	if u, ok := r.users[userID]; ok {
		u.Activate(time.Now().UTC())
	}
	return nil
}

func TestAuthHandler_FullLoginMeLogoutAndErrorCodes(t *testing.T) {
	email, _ := domain.NewEmail("linyu@spotway.app")
	provider := &stubOAuthProvider{
		profile: domain.OAuthIdentityProfile{
			Provider:       domain.ProviderGitHub,
			ProviderUserID: "42",
			ProviderLogin:  "linyu",
			DisplayName:    "林屿",
			VerifiedEmail:  email,
			AvatarURL:      "https://avatars.example/42.png",
		},
	}
	repo := &inMemoryAuthRepo{users: map[uuid.UUID]*domain.User{}, sessions: map[string]*domain.Session{}}
	svc := appauth.NewService(repo, provider, appauth.Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "test-secret-32-bytes-hmac-key!!!",
	})
	handler := NewAuthHandler(svc, false)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/auth/github/login", handler.GitHubLogin)
	mux.HandleFunc("GET /api/v1/auth/github/callback", handler.GitHubCallback)
	mux.Handle("GET /api/v1/auth/me", handler.RequireSession(http.HandlerFunc(handler.Me)))
	mux.Handle("POST /api/v1/auth/logout", handler.RequireSession(http.HandlerFunc(handler.Logout)))

	// 1. Unauthenticated /auth/me -> 401 code=20001
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", rec.Code)
	}
	var env map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	if int(env["code"].(float64)) != CodeUnauthorized {
		t.Fatalf("expected code 20001, got %v", env["code"])
	}

	// 2. Start login -> 302 + spotway_oauth_state cookie
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/login?redirect=/", nil))
	if rec.Code != http.StatusFound {
		t.Fatalf("expected 302 on login, got %d", rec.Code)
	}
	loc, _ := url.Parse(rec.Header().Get("Location"))
	stateNonce := loc.Query().Get("state")
	var stateCookie *http.Cookie
	for _, c := range rec.Result().Cookies() {
		if c.Name == OAuthStateCookieName {
			stateCookie = c
		}
	}
	if stateCookie == nil || !stateCookie.HttpOnly || stateCookie.Path != "/api/v1/auth/github/callback" {
		t.Fatalf("unexpected oauth state cookie: %+v", stateCookie)
	}

	// 3. Callback with tampered state -> 302 redirect to frontend with oauth_state_invalid
	reqBad := httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/callback?code=c1&state=wrong", nil)
	reqBad.AddCookie(stateCookie)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, reqBad)
	if rec.Code != http.StatusFound {
		t.Fatalf("expected 302 redirect on invalid state, got %d body=%s", rec.Code, rec.Body.String())
	}
	if gotLoc := rec.Header().Get("Location"); gotLoc != "http://localhost:3000/?error=oauth_state_invalid" {
		t.Fatalf("expected redirect to oauth_state_invalid, got %q", gotLoc)
	}

	// 3b. Callback when user cancels on GitHub (?error=access_denied) -> 302 redirect with oauth_denied
	reqDenied := httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/callback?error=access_denied", nil)
	reqDenied.AddCookie(stateCookie)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, reqDenied)
	if rec.Code != http.StatusFound || rec.Header().Get("Location") != "http://localhost:3000/?error=oauth_denied" {
		t.Fatalf("expected 302 redirect to oauth_denied, got status=%d loc=%q", rec.Code, rec.Header().Get("Location"))
	}

	// 4. Callback with valid state -> 302 + spotway_session cookie
	reqCB := httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/callback?code=c1&state="+url.QueryEscape(stateNonce), nil)
	reqCB.AddCookie(stateCookie)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, reqCB)
	if rec.Code != http.StatusFound {
		t.Fatalf("expected 302 on callback, got %d body=%s", rec.Code, rec.Body.String())
	}
	var sessionCookie *http.Cookie
	for _, c := range rec.Result().Cookies() {
		if c.Name == SessionCookieName {
			sessionCookie = c
		}
	}
	if sessionCookie == nil || !sessionCookie.HttpOnly || sessionCookie.MaxAge != 2592000 {
		t.Fatalf("unexpected session cookie: %+v", sessionCookie)
	}

	// 5. Authenticated /auth/me -> 200 code=0 with user info
	reqMe := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	reqMe.AddCookie(sessionCookie)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, reqMe)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /auth/me, got %d", rec.Code)
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	if int(env["code"].(float64)) != 0 || env["data"].(map[string]any)["email"] != "linyu@spotway.app" {
		t.Fatalf("unexpected /auth/me body: %v", env)
	}

	// 6. Logout -> 200 code=0 logged_out=true, then /auth/me -> 401 code=20001
	reqOut := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", nil)
	reqOut.AddCookie(sessionCookie)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, reqOut)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on logout, got %d", rec.Code)
	}
	reqMe2 := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	reqMe2.AddCookie(sessionCookie)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, reqMe2)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 after logout, got %d", rec.Code)
	}

	// 7. Callback without verified email -> 302 redirect with oauth_verified_email_required
	provider.err = domain.ErrVerifiedEmailRequired
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/login", nil))
	loc2, _ := url.Parse(rec.Header().Get("Location"))
	var sc2 *http.Cookie
	for _, c := range rec.Result().Cookies() {
		if c.Name == OAuthStateCookieName {
			sc2 = c
		}
	}
	reqNoEmail := httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/callback?code=c2&state="+url.QueryEscape(loc2.Query().Get("state")), nil)
	reqNoEmail.AddCookie(sc2)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, reqNoEmail)
	if rec.Code != http.StatusFound || rec.Header().Get("Location") != "http://localhost:3000/?error=oauth_verified_email_required" {
		t.Fatalf("expected 302 redirect to oauth_verified_email_required, got status=%d loc=%q", rec.Code, rec.Header().Get("Location"))
	}

	// 8. Callback upstream failure -> 302 redirect with oauth_upstream_failed
	provider.err = errors.New("github 502 bad gateway")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/login", nil))
	loc3, _ := url.Parse(rec.Header().Get("Location"))
	var sc3 *http.Cookie
	for _, c := range rec.Result().Cookies() {
		if c.Name == OAuthStateCookieName {
			sc3 = c
		}
	}
	reqUpstream := httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/callback?code=c3&state="+url.QueryEscape(loc3.Query().Get("state")), nil)
	reqUpstream.AddCookie(sc3)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, reqUpstream)
	if rec.Code != http.StatusFound || rec.Header().Get("Location") != "http://localhost:3000/?error=oauth_upstream_failed" {
		t.Fatalf("expected 302 redirect to oauth_upstream_failed, got status=%d loc=%q", rec.Code, rec.Header().Get("Location"))
	}
}

func TestResponse_InviteErrorCodesAndRequireSessionInfraFailure(t *testing.T) {
	// 1. Verify writeDomainError maps invite errors & preserves 401/500 boundary
	checkErr := func(err error, wantHTTP int, wantCode int) {
		t.Helper()
		rec := httptest.NewRecorder()
		writeDomainError(rec, err)
		if rec.Code != wantHTTP {
			t.Fatalf("err %v: expected HTTP %d, got %d body=%s", err, wantHTTP, rec.Code, rec.Body.String())
		}
		var env map[string]any
		if uErr := json.Unmarshal(rec.Body.Bytes(), &env); uErr != nil {
			t.Fatalf("unmarshal response: %v", uErr)
		}
		if int(env["code"].(float64)) != wantCode {
			t.Fatalf("err %v: expected code %d, got %v", err, wantCode, env["code"])
		}
	}

	checkErr(domain.ErrInviteCodeInvalid, http.StatusBadRequest, CodeInviteCodeInvalid)
	checkErr(domain.ErrInviteCodeUnavailable, http.StatusBadRequest, CodeInviteCodeUnavailable)
	checkErr(domain.ErrOAuthProviderNotConfigured, http.StatusServiceUnavailable, CodeOAuthProviderUnavailable)
	checkErr(domain.ErrUnauthorized, http.StatusUnauthorized, CodeUnauthorized)
	checkErr(errors.New("pgbouncer timeout"), http.StatusInternalServerError, CodeInternalError)

	// Verify CodeInviteRequired business error -> HTTP 403 code=20005
	rec403 := httptest.NewRecorder()
	writeBusinessError(rec403, CodeInviteRequired, "")
	if rec403.Code != http.StatusForbidden {
		t.Fatalf("expected HTTP 403 for CodeInviteRequired, got %d", rec403.Code)
	}
	var env403 map[string]any
	_ = json.Unmarshal(rec403.Body.Bytes(), &env403)
	if int(env403["code"].(float64)) != 20005 {
		t.Fatalf("expected code 20005, got %v", env403["code"])
	}

	// 2. RequireSession returns 500/10500 on DB infra failure (NOT 401/20001) and /auth/me exposes only access_status
	email, _ := domain.NewEmail("wait@spotway.app")
	provider := &stubOAuthProvider{
		profile: domain.OAuthIdentityProfile{
			Provider:       domain.ProviderGitHub,
			ProviderUserID: "100",
			ProviderLogin:  "waituser",
			DisplayName:    "排队用户",
			VerifiedEmail:  email,
		},
	}
	repo := &inMemoryAuthRepo{users: map[uuid.UUID]*domain.User{}, sessions: map[string]*domain.Session{}}
	svc := appauth.NewService(repo, provider, appauth.Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "test-secret-32-bytes-hmac-key!!!",
	})
	handler := NewAuthHandler(svc, false)
	router := NewRouter(RouterDeps{Auth: handler})

	// Perform login to get a real session cookie
	start, err := svc.StartGitHubLogin("/")
	if err != nil {
		t.Fatalf("StartGitHubLogin: %v", err)
	}
	cb, err := svc.CompleteGitHubCallback(context.Background(), "c1", start.Nonce, start.StateCookieValue)
	if err != nil {
		t.Fatalf("CompleteGitHubCallback: %v", err)
	}
	sessCookie := &http.Cookie{Name: SessionCookieName, Value: cb.SessionToken}

	// /auth/me returns access_status="waitlisted" and NO activated_at
	reqMe := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	reqMe.AddCookie(sessCookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, reqMe)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /auth/me, got %d body=%s", rec.Code, rec.Body.String())
	}
	var env map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	data := env["data"].(map[string]any)
	if data["access_status"] != "waitlisted" {
		t.Fatalf("expected access_status=waitlisted, got %v", data["access_status"])
	}
	if _, hasAct := data["activated_at"]; hasAct {
		t.Fatalf("/auth/me must NOT expose activated_at: %v", data)
	}

	// Simulate DB failure during session lookup -> 500 / 10500
	repo.findSessionErr = errors.New("connection pool exhausted")
	reqFail := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	reqFail.AddCookie(sessCookie)
	recFail := httptest.NewRecorder()
	router.ServeHTTP(recFail, reqFail)
	if recFail.Code != http.StatusInternalServerError {
		t.Fatalf("expected HTTP 500 on DB error in RequireSession, got %d body=%s", recFail.Code, recFail.Body.String())
	}
	var envFail map[string]any
	_ = json.Unmarshal(recFail.Body.Bytes(), &envFail)
	if int(envFail["code"].(float64)) != CodeInternalError {
		t.Fatalf("expected code 10500 on DB error, got %v", envFail["code"])
	}
}

func TestAuthHandler_RequireActiveUserBlocksAll13RoutesAndAllowsLogout(t *testing.T) {
	email, _ := domain.NewEmail("wait13@spotway.app")
	provider := &stubOAuthProvider{
		profile: domain.OAuthIdentityProfile{
			Provider:       domain.ProviderGitHub,
			ProviderUserID: "130",
			ProviderLogin:  "wait13",
			DisplayName:    "排队13路由",
			VerifiedEmail:  email,
		},
	}
	repo := &inMemoryAuthRepo{users: map[uuid.UUID]*domain.User{}, sessions: map[string]*domain.Session{}}
	svc := appauth.NewService(repo, provider, appauth.Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "test-secret-32-bytes-hmac-key!!!",
	})
	router := NewRouter(RouterDeps{
		Auth:  NewAuthHandler(svc, false),
		Trip:  NewTripHandler(nil),
		Media: NewMediaHandler(nil),
		Place: NewPlaceHandler(nil),
		Fx:    NewFxHandler(nil),
	})

	start, _ := svc.StartGitHubLogin("/")
	cb, err := svc.CompleteGitHubCallback(context.Background(), "c1", start.Nonce, start.StateCookieValue)
	if err != nil {
		t.Fatalf("CompleteGitHubCallback: %v", err)
	}
	sessCookie := &http.Cookie{Name: SessionCookieName, Value: cb.SessionToken}

	routes := []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/api/v1/trip"},
		{http.MethodPatch, "/api/v1/trip"},
		{http.MethodPatch, "/api/v1/trip/days/00000000-0000-0000-0000-000000000001"},
		{http.MethodDelete, "/api/v1/trip/days/00000000-0000-0000-0000-000000000001"},
		{http.MethodPost, "/api/v1/trip/items"},
		{http.MethodPatch, "/api/v1/trip/items/00000000-0000-0000-0000-000000000001"},
		{http.MethodDelete, "/api/v1/trip/items/00000000-0000-0000-0000-000000000001"},
		{http.MethodPost, "/api/v1/trip/items/batch-schedule"},
		{http.MethodPost, "/api/v1/media"},
		{http.MethodGet, "/api/v1/media/00000000-0000-0000-0000-000000000001"},
		{http.MethodGet, "/api/v1/places/search?q=kyoto"},
		{http.MethodGet, "/api/v1/places/reverse?lat=35&lng=135"},
		{http.MethodGet, "/api/v1/fx-rates"},
	}

	for _, rt := range routes {
		req := httptest.NewRequest(rt.method, rt.path, nil)
		req.AddCookie(sessCookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s %s: expected 403 for waitlisted user, got %d body=%s", rt.method, rt.path, rec.Code, rec.Body.String())
		}
		if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
			t.Fatalf("%s %s: expected application/json response, got %q", rt.method, rt.path, ct)
		}
		var env map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
			t.Fatalf("%s %s: invalid JSON body: %v", rt.method, rt.path, err)
		}
		if int(env["code"].(float64)) != CodeInviteRequired {
			t.Fatalf("%s %s: expected code 20005, got %v", rt.method, rt.path, env["code"])
		}
	}

	// Waitlisted user can still POST /api/v1/auth/logout cleanly
	reqOut := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", nil)
	reqOut.AddCookie(sessCookie)
	recOut := httptest.NewRecorder()
	router.ServeHTTP(recOut, reqOut)
	if recOut.Code != http.StatusOK {
		t.Fatalf("expected 200 on waitlisted logout, got %d body=%s", recOut.Code, recOut.Body.String())
	}
}

func TestAuthHandler_RedeemInviteAndRateLimit(t *testing.T) {
	email, _ := domain.NewEmail("redeem@spotway.app")
	provider := &stubOAuthProvider{
		profile: domain.OAuthIdentityProfile{
			Provider:       domain.ProviderGitHub,
			ProviderUserID: "200",
			ProviderLogin:  "redeem",
			DisplayName:    "核销用户",
			VerifiedEmail:  email,
		},
	}
	repo := &inMemoryAuthRepo{users: map[uuid.UUID]*domain.User{}, sessions: map[string]*domain.Session{}}
	svc := appauth.NewService(repo, provider, appauth.Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "test-secret-32-bytes-hmac-key!!!",
	})
	router := NewRouter(RouterDeps{Auth: NewAuthHandler(svc, false)})

	start, _ := svc.StartGitHubLogin("/")
	cb, err := svc.CompleteGitHubCallback(context.Background(), "c1", start.Nonce, start.StateCookieValue)
	if err != nil {
		t.Fatalf("CompleteGitHubCallback: %v", err)
	}
	sessCookie := &http.Cookie{Name: SessionCookieName, Value: cb.SessionToken}

	postRedeem := func(body string, withCookie bool) (*httptest.ResponseRecorder, map[string]any) {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/invite/redeem", bytes.NewBufferString(body))
		req.Header.Set("Content-Type", "application/json")
		if withCookie {
			req.AddCookie(sessCookie)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		var env map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &env)
		return rec, env
	}

	// 1. Unauthenticated -> 401/20001
	rec, env := postRedeem(`{"code":"SPOT-2026-BETA"}`, false)
	if rec.Code != http.StatusUnauthorized || int(env["code"].(float64)) != CodeUnauthorized {
		t.Fatalf("expected 401/20001 unauthenticated, got %d %v", rec.Code, env)
	}

	// 2. Malformed JSON -> 400/10001 (uses 1 token)
	rec, env = postRedeem(`{not-json`, true)
	if rec.Code != http.StatusBadRequest || int(env["code"].(float64)) != CodeInvalidArgument {
		t.Fatalf("expected 400/10001 malformed json, got %d %v", rec.Code, env)
	}

	// 3. Invalid / not-found code -> 400/20006 (uses token #2)
	repo.redeemErr = domain.ErrInviteCodeNotFound
	rec, env = postRedeem(`{"code":"SPOT-NOPE-0001"}`, true)
	if rec.Code != http.StatusBadRequest || int(env["code"].(float64)) != CodeInviteCodeInvalid {
		t.Fatalf("expected 400/20006 invalid code, got %d %v", rec.Code, env)
	}

	// 4. Unavailable code -> 400/20007 (uses token #3)
	repo.redeemErr = domain.ErrInviteCodeUnavailable
	rec, env = postRedeem(`{"code":"SPOT-FULL-0001"}`, true)
	if rec.Code != http.StatusBadRequest || int(env["code"].(float64)) != CodeInviteCodeUnavailable {
		t.Fatalf("expected 400/20007 unavailable code, got %d %v", rec.Code, env)
	}

	// 5. Valid code -> 200 code=0 data={"access_status":"active"} (uses token #4)
	repo.redeemErr = nil
	rec, env = postRedeem(`{"code":"  spot-2026-beta  "}`, true)
	if rec.Code != http.StatusOK || int(env["code"].(float64)) != 0 {
		t.Fatalf("expected 200/0 on valid redeem, got %d %v", rec.Code, env)
	}
	data := env["data"].(map[string]any)
	if len(data) != 1 || data["access_status"] != "active" {
		t.Fatalf("expected exact minimal data {access_status:active}, got %v", data)
	}

	// 6. Rate limit: 10 req/min per user (already used 4 tokens; 6 more succeed, 11th returns 429/10002)
	for i := 5; i <= 10; i++ {
		rec, _ = postRedeem(`{"code":"SPOT-2026-BETA"}`, true)
		if rec.Code != http.StatusOK {
			t.Fatalf("request %d within 10/min limit failed: %d %s", i, rec.Code, rec.Body.String())
		}
	}
	rec, env = postRedeem(`{"code":"SPOT-2026-BETA"}`, true)
	if rec.Code != http.StatusTooManyRequests || int(env["code"].(float64)) != CodeRateLimited {
		t.Fatalf("expected 429/10002 on 11th redeem request, got %d %v", rec.Code, env)
	}
}

type stubNamedOAuthProvider struct {
	authBase string
	profile  domain.OAuthIdentityProfile
	err      error
}

func (s *stubNamedOAuthProvider) AuthorizeURL(state, redirectURI string) string {
	return s.authBase + "?client_id=cid&state=" + url.QueryEscape(state) + "&redirect_uri=" + url.QueryEscape(redirectURI)
}
func (s *stubNamedOAuthProvider) ExchangeCode(_ context.Context, _, _ string) (string, error) {
	return "tok_ok", nil
}
func (s *stubNamedOAuthProvider) FetchUserProfile(_ context.Context, _ string) (domain.OAuthIdentityProfile, error) {
	if s.err != nil {
		return domain.OAuthIdentityProfile{}, s.err
	}
	return s.profile, nil
}

func TestAuthHandler_GiteeRoutesCookiePathIsolationMixUpAndUnconfiguredRedirect(t *testing.T) {
	email, _ := domain.NewEmail("linyu@spotway.app")
	ghProvider := &stubNamedOAuthProvider{
		authBase: "https://github.com/login/oauth/authorize",
		profile: domain.OAuthIdentityProfile{
			Provider:       domain.ProviderGitHub,
			ProviderUserID: "gh-42",
			ProviderLogin:  "linyu-gh",
			DisplayName:    "林屿",
			VerifiedEmail:  email,
			AvatarURL:      "https://avatars.example/gh.png",
		},
	}
	giteeProvider := &stubNamedOAuthProvider{
		authBase: "https://gitee.com/oauth/authorize",
		profile: domain.OAuthIdentityProfile{
			Provider:       domain.ProviderGitee,
			ProviderUserID: "gitee-99",
			ProviderLogin:  "linyu-gitee",
			DisplayName:    "林屿 Gitee",
			VerifiedEmail:  email,
			AvatarURL:      "",
		},
	}

	repo := &inMemoryAuthRepo{users: map[uuid.UUID]*domain.User{}, sessions: map[string]*domain.Session{}}
	svc := appauth.NewServiceWithProviders(repo, map[string]domain.OAuthProviderClient{
		domain.ProviderGitHub: ghProvider,
		domain.ProviderGitee:  giteeProvider,
	}, appauth.Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "test-secret-32-bytes-hmac-key!!!",
	})
	router := NewRouter(RouterDeps{Auth: NewAuthHandler(svc, false)})

	findCookie := func(cookies []*http.Cookie, name string) *http.Cookie {
		for _, c := range cookies {
			if c.Name == name {
				return c
			}
		}
		return nil
	}

	// 1. Parallel login start: GitHub and Gitee issue path-isolated state cookies
	recGH := httptest.NewRecorder()
	router.ServeHTTP(recGH, httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/login?redirect=/", nil))
	if recGH.Code != http.StatusFound {
		t.Fatalf("expected 302 on github login, got %d", recGH.Code)
	}
	ghLoc, _ := url.Parse(recGH.Header().Get("Location"))
	ghStateCookie := findCookie(recGH.Result().Cookies(), OAuthStateCookieName)
	if ghStateCookie == nil || ghStateCookie.Path != "/api/v1/auth/github/callback" || !ghStateCookie.HttpOnly || ghStateCookie.MaxAge != 600 {
		t.Fatalf("unexpected github state cookie: %+v", ghStateCookie)
	}

	recGitee := httptest.NewRecorder()
	router.ServeHTTP(recGitee, httptest.NewRequest(http.MethodGet, "/api/v1/auth/gitee/login?redirect=/plan", nil))
	if recGitee.Code != http.StatusFound {
		t.Fatalf("expected 302 on gitee login, got %d body=%s", recGitee.Code, recGitee.Body.String())
	}
	giteeLoc, _ := url.Parse(recGitee.Header().Get("Location"))
	if !strings.HasPrefix(giteeLoc.String(), "https://gitee.com/oauth/authorize?") {
		t.Fatalf("expected redirect to gitee authorize, got %s", giteeLoc.String())
	}
	giteeStateCookie := findCookie(recGitee.Result().Cookies(), OAuthStateCookieName)
	if giteeStateCookie == nil || giteeStateCookie.Path != "/api/v1/auth/gitee/callback" || !giteeStateCookie.HttpOnly || giteeStateCookie.MaxAge != 600 {
		t.Fatalf("unexpected gitee state cookie: %+v", giteeStateCookie)
	}

	// 2. Cross-provider Mix-Up: submitting GitHub state cookie to Gitee callback -> 302 /?error=oauth_state_invalid, clears gitee cookie, no session
	reqMixUp := httptest.NewRequest(http.MethodGet, "/api/v1/auth/gitee/callback?code=c1&state="+url.QueryEscape(ghLoc.Query().Get("state")), nil)
	reqMixUp.AddCookie(ghStateCookie)
	recMix := httptest.NewRecorder()
	router.ServeHTTP(recMix, reqMixUp)
	if recMix.Code != http.StatusFound || recMix.Header().Get("Location") != "http://localhost:3000/?error=oauth_state_invalid" {
		t.Fatalf("expected 302 oauth_state_invalid on mix-up, got %d %q", recMix.Code, recMix.Header().Get("Location"))
	}
	clearedMix := findCookie(recMix.Result().Cookies(), OAuthStateCookieName)
	if clearedMix == nil || clearedMix.Path != "/api/v1/auth/gitee/callback" || clearedMix.MaxAge != -1 {
		t.Fatalf("expected gitee state cookie cleared on callback, got %+v", clearedMix)
	}
	if findCookie(recMix.Result().Cookies(), SessionCookieName) != nil {
		t.Fatalf("must not issue session cookie on mix-up")
	}

	// 3. Valid Gitee callback -> 302 /plan + spotway_session cookie + clears gitee state cookie
	reqGiteeCB := httptest.NewRequest(http.MethodGet, "/api/v1/auth/gitee/callback?code=g_ok&state="+url.QueryEscape(giteeLoc.Query().Get("state")), nil)
	reqGiteeCB.AddCookie(giteeStateCookie)
	recOK := httptest.NewRecorder()
	router.ServeHTTP(recOK, reqGiteeCB)
	if recOK.Code != http.StatusFound || recOK.Header().Get("Location") != "http://localhost:3000/plan" {
		t.Fatalf("expected 302 to /plan, got %d %q", recOK.Code, recOK.Header().Get("Location"))
	}
	if sess := findCookie(recOK.Result().Cookies(), SessionCookieName); sess == nil || !sess.HttpOnly || sess.MaxAge != sessionMaxAgeSec {
		t.Fatalf("expected valid session cookie, got %+v", sess)
	}
	if cleared := findCookie(recOK.Result().Cookies(), OAuthStateCookieName); cleared == nil || cleared.Path != "/api/v1/auth/gitee/callback" || cleared.MaxAge != -1 {
		t.Fatalf("expected gitee state cookie cleared on success, got %+v", cleared)
	}

	// 4. Gitee callback error mappings: access_denied, verified email required, upstream error
	reqDenied := httptest.NewRequest(http.MethodGet, "/api/v1/auth/gitee/callback?error=access_denied", nil)
	recDenied := httptest.NewRecorder()
	router.ServeHTTP(recDenied, reqDenied)
	if recDenied.Code != http.StatusFound || recDenied.Header().Get("Location") != "http://localhost:3000/?error=oauth_denied" {
		t.Fatalf("expected oauth_denied, got %d %q", recDenied.Code, recDenied.Header().Get("Location"))
	}

	giteeProvider.err = domain.ErrVerifiedEmailRequired
	reqNoEmail := httptest.NewRequest(http.MethodGet, "/api/v1/auth/gitee/callback?code=g2&state="+url.QueryEscape(giteeLoc.Query().Get("state")), nil)
	reqNoEmail.AddCookie(giteeStateCookie)
	recNoEmail := httptest.NewRecorder()
	router.ServeHTTP(recNoEmail, reqNoEmail)
	if recNoEmail.Code != http.StatusFound || recNoEmail.Header().Get("Location") != "http://localhost:3000/?error=oauth_verified_email_required" {
		t.Fatalf("expected oauth_verified_email_required, got %d %q", recNoEmail.Code, recNoEmail.Header().Get("Location"))
	}

	giteeProvider.err = errors.New("gitee 503")
	reqUpstream := httptest.NewRequest(http.MethodGet, "/api/v1/auth/gitee/callback?code=g3&state="+url.QueryEscape(giteeLoc.Query().Get("state")), nil)
	reqUpstream.AddCookie(giteeStateCookie)
	recUpstream := httptest.NewRecorder()
	router.ServeHTTP(recUpstream, reqUpstream)
	if recUpstream.Code != http.StatusFound || recUpstream.Header().Get("Location") != "http://localhost:3000/?error=oauth_upstream_failed" {
		t.Fatalf("expected oauth_upstream_failed, got %d %q", recUpstream.Code, recUpstream.Header().Get("Location"))
	}

	// 5. Unconfigured Gitee provider: /api/v1/auth/gitee/login redirects 302 to /?error=oauth_upstream_failed (NOT raw JSON)
	ghOnlySvc := appauth.NewServiceWithProviders(repo, map[string]domain.OAuthProviderClient{
		domain.ProviderGitHub: ghProvider,
	}, appauth.Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "test-secret-32-bytes-hmac-key!!!",
	})
	ghOnlyRouter := NewRouter(RouterDeps{Auth: NewAuthHandler(ghOnlySvc, false)})
	recUnconf := httptest.NewRecorder()
	ghOnlyRouter.ServeHTTP(recUnconf, httptest.NewRequest(http.MethodGet, "/api/v1/auth/gitee/login?redirect=/", nil))
	if recUnconf.Code != http.StatusFound || recUnconf.Header().Get("Location") != "http://localhost:3000/?error=oauth_upstream_failed" {
		t.Fatalf("expected 302 redirect to oauth_upstream_failed for unconfigured gitee, got %d %q body=%s", recUnconf.Code, recUnconf.Header().Get("Location"), recUnconf.Body.String())
	}
}

func TestAuthHandler_OAuthErrorRedirectPreservesCliAuthReq(t *testing.T) {
	email, _ := domain.NewEmail("cli-err@spotway.app")
	ghProvider := &stubOAuthProvider{
		profile: domain.OAuthIdentityProfile{
			Provider:       domain.ProviderGitHub,
			ProviderUserID: "gh-99",
			ProviderLogin:  "clierr",
			DisplayName:    "林屿",
			VerifiedEmail:  email,
		},
	}
	giteeProvider := &stubOAuthProvider{
		profile: domain.OAuthIdentityProfile{
			Provider:       domain.ProviderGitee,
			ProviderUserID: "gt-99",
			ProviderLogin:  "clierr-gt",
			DisplayName:    "林屿",
			VerifiedEmail:  email,
		},
	}
	repo := &inMemoryAuthRepo{users: map[uuid.UUID]*domain.User{}, sessions: map[string]*domain.Session{}}
	svc := appauth.NewServiceWithProviders(repo, map[string]domain.OAuthProviderClient{
		domain.ProviderGitHub: ghProvider,
		domain.ProviderGitee:  giteeProvider,
	}, appauth.Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "test-secret-32-bytes-hmac-key!!!",
	})
	router := NewRouter(RouterDeps{Auth: NewAuthHandler(svc, false)})

	const cliRedirect = "/cli-auth?req=req_tok_abc123"
	findCookie := func(cookies []*http.Cookie, name string) *http.Cookie {
		for _, c := range cookies {
			if c.Name == name {
				return c
			}
		}
		return nil
	}
	assertRedirect := func(t *testing.T, locRaw, wantPath, wantReq, wantErr string) {
		t.Helper()
		u, err := url.Parse(locRaw)
		if err != nil {
			t.Fatalf("parse redirect %q: %v", locRaw, err)
		}
		if u.Scheme+"://"+u.Host != "http://localhost:3000" {
			t.Fatalf("unexpected origin in %q", locRaw)
		}
		if u.Path != wantPath {
			t.Fatalf("redirect path = %q, want %q (full=%q)", u.Path, wantPath, locRaw)
		}
		if gotReq := u.Query().Get("req"); gotReq != wantReq {
			t.Fatalf("redirect req = %q, want %q (full=%q)", gotReq, wantReq, locRaw)
		}
		if gotErr := u.Query().Get("error"); gotErr != wantErr {
			t.Fatalf("redirect error = %q, want %q (full=%q)", gotErr, wantErr, locRaw)
		}
	}

	// Start GitHub login from /cli-auth?req=...
	recStart := httptest.NewRecorder()
	router.ServeHTTP(recStart, httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/login?redirect="+url.QueryEscape(cliRedirect), nil))
	if recStart.Code != http.StatusFound {
		t.Fatalf("expected 302 start, got %d", recStart.Code)
	}
	ghStateCookie := findCookie(recStart.Result().Cookies(), OAuthStateCookieName)
	ghStartLoc, _ := url.Parse(recStart.Header().Get("Location"))
	ghNonce := ghStartLoc.Query().Get("state")

	// 1. User cancels on GitHub -> stays on /cli-auth?req=...&error=oauth_denied
	reqCancel := httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/callback?error=access_denied", nil)
	reqCancel.AddCookie(ghStateCookie)
	recCancel := httptest.NewRecorder()
	router.ServeHTTP(recCancel, reqCancel)
	if recCancel.Code != http.StatusFound {
		t.Fatalf("expected 302 on cancel, got %d", recCancel.Code)
	}
	assertRedirect(t, recCancel.Header().Get("Location"), "/cli-auth", "req_tok_abc123", "oauth_denied")

	// 2. Callback fails with ErrVerifiedEmailRequired -> stays on /cli-auth?req=...&error=oauth_verified_email_required
	ghProvider.err = domain.ErrVerifiedEmailRequired
	reqNoEmail := httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/callback?code=c1&state="+url.QueryEscape(ghNonce), nil)
	reqNoEmail.AddCookie(ghStateCookie)
	recNoEmail := httptest.NewRecorder()
	router.ServeHTTP(recNoEmail, reqNoEmail)
	if recNoEmail.Code != http.StatusFound {
		t.Fatalf("expected 302 on unverified email, got %d", recNoEmail.Code)
	}
	assertRedirect(t, recNoEmail.Header().Get("Location"), "/cli-auth", "req_tok_abc123", "oauth_verified_email_required")

	// 3. Callback fails with upstream error -> stays on /cli-auth?req=...&error=oauth_upstream_failed
	ghProvider.err = errors.New("github 502")
	reqUpstream := httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/callback?code=c2&state="+url.QueryEscape(ghNonce), nil)
	reqUpstream.AddCookie(ghStateCookie)
	recUpstream := httptest.NewRecorder()
	router.ServeHTTP(recUpstream, reqUpstream)
	if recUpstream.Code != http.StatusFound {
		t.Fatalf("expected 302 on upstream failure, got %d", recUpstream.Code)
	}
	assertRedirect(t, recUpstream.Header().Get("Location"), "/cli-auth", "req_tok_abc123", "oauth_upstream_failed")

	// 4. Provider mix-up (GitHub state cookie sent to Gitee callback) must NOT trust cookie redirect -> falls back to /
	reqMixup := httptest.NewRequest(http.MethodGet, "/api/v1/auth/gitee/callback?error=access_denied", nil)
	reqMixup.AddCookie(ghStateCookie)
	recMixup := httptest.NewRecorder()
	router.ServeHTTP(recMixup, reqMixup)
	assertRedirect(t, recMixup.Header().Get("Location"), "/", "", "oauth_denied")

	// 5. Tampered cookie falls back to /
	reqTampered := httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/callback?error=access_denied", nil)
	reqTampered.AddCookie(&http.Cookie{Name: OAuthStateCookieName, Value: "tampered.sig"})
	recTampered := httptest.NewRecorder()
	router.ServeHTTP(recTampered, reqTampered)
	assertRedirect(t, recTampered.Header().Get("Location"), "/", "", "oauth_denied")

	// 6. Unconfigured provider on oauthLogin preserves /cli-auth?req=...&error=oauth_upstream_failed
	ghOnlySvc := appauth.NewServiceWithProviders(repo, map[string]domain.OAuthProviderClient{
		domain.ProviderGitHub: ghProvider,
	}, appauth.Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "test-secret-32-bytes-hmac-key!!!",
	})
	ghOnlyRouter := NewRouter(RouterDeps{Auth: NewAuthHandler(ghOnlySvc, false)})
	recUnconf := httptest.NewRecorder()
	ghOnlyRouter.ServeHTTP(recUnconf, httptest.NewRequest(http.MethodGet, "/api/v1/auth/gitee/login?redirect="+url.QueryEscape(cliRedirect), nil))
	if recUnconf.Code != http.StatusFound {
		t.Fatalf("expected 302 on unconfigured gitee, got %d", recUnconf.Code)
	}
	assertRedirect(t, recUnconf.Header().Get("Location"), "/cli-auth", "req_tok_abc123", "oauth_upstream_failed")

	// 7. Open redirect attempt on unconfigured provider still falls back to /
	recOpen := httptest.NewRecorder()
	ghOnlyRouter.ServeHTTP(recOpen, httptest.NewRequest(http.MethodGet, "/api/v1/auth/gitee/login?redirect="+url.QueryEscape("https://evil.example/cli-auth?req=1"), nil))
	assertRedirect(t, recOpen.Header().Get("Location"), "/", "", "oauth_upstream_failed")
}
