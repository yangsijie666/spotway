package http

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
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
	users    map[uuid.UUID]*domain.User
	sessions map[string]*domain.Session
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
