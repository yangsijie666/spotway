package oauth

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

func TestGiteeClient_AuthorizeURL(t *testing.T) {
	client := NewGiteeClient("gitee_cid", "gitee_secret")
	rawURL := client.AuthorizeURL("nonce-xyz", "https://spotway.app/api/v1/auth/gitee/callback")

	parsed, err := url.Parse(rawURL)
	if err != nil {
		t.Fatalf("expected valid URL, got %v", err)
	}
	if parsed.Scheme != "https" || parsed.Host != "gitee.com" || parsed.Path != "/oauth/authorize" {
		t.Fatalf("unexpected authorize endpoint: %s", rawURL)
	}
	q := parsed.Query()
	if q.Get("client_id") != "gitee_cid" {
		t.Fatalf("expected client_id=gitee_cid, got %q", q.Get("client_id"))
	}
	if q.Get("redirect_uri") != "https://spotway.app/api/v1/auth/gitee/callback" {
		t.Fatalf("unexpected redirect_uri: %q", q.Get("redirect_uri"))
	}
	if q.Get("response_type") != "code" {
		t.Fatalf("expected response_type=code, got %q", q.Get("response_type"))
	}
	if q.Get("scope") != "user_info emails" {
		t.Fatalf("expected scope='user_info emails', got %q", q.Get("scope"))
	}
	if q.Get("state") != "nonce-xyz" {
		t.Fatalf("expected state=nonce-xyz, got %q", q.Get("state"))
	}
}

func TestGiteeClient_ExchangeCode_FormAndRetryPolicy(t *testing.T) {
	var attempts atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/oauth/token" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if attempts.Add(1) == 1 {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/x-www-form-urlencoded") {
			t.Errorf("expected form-urlencoded Content-Type, got %q", r.Header.Get("Content-Type"))
		}
		if r.Header.Get("Accept") != "application/json" {
			t.Errorf("expected Accept: application/json, got %q", r.Header.Get("Accept"))
		}
		if r.Header.Get("User-Agent") != "SpotWay-Backend" {
			t.Errorf("expected User-Agent: SpotWay-Backend, got %q", r.Header.Get("User-Agent"))
		}
		if err := r.ParseForm(); err != nil {
			t.Errorf("ParseForm failed: %v", err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if r.PostForm.Get("grant_type") != "authorization_code" ||
			r.PostForm.Get("code") != "code_123" ||
			r.PostForm.Get("client_id") != "cid" ||
			r.PostForm.Get("client_secret") != "csec" ||
			r.PostForm.Get("redirect_uri") != "https://spotway.app/api/v1/auth/gitee/callback" {
			t.Errorf("unexpected form fields: %v", r.PostForm)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"access_token": "gitee_tok_abc",
			"token_type":   "bearer",
		})
	}))
	defer srv.Close()

	client := NewGiteeClientWithBaseURLs("cid", "csec", srv.URL, srv.URL, srv.Client())
	tok, err := client.ExchangeCode(context.Background(), "code_123", "https://spotway.app/api/v1/auth/gitee/callback")
	if err != nil {
		t.Fatalf("ExchangeCode failed: %v", err)
	}
	if tok != "gitee_tok_abc" {
		t.Fatalf("expected gitee_tok_abc, got %q", tok)
	}
	if attempts.Load() != 2 {
		t.Fatalf("expected 1 retry on 5xx (2 total attempts), got %d", attempts.Load())
	}
}

func TestGiteeClient_ExchangeCode_4xxDoesNotRetryAndMissingTokenFails(t *testing.T) {
	var attempts atomic.Int32
	srv4xx := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts.Add(1)
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":"invalid_grant"}`))
	}))
	defer srv4xx.Close()

	client := NewGiteeClientWithBaseURLs("cid", "csec", srv4xx.URL, srv4xx.URL, srv4xx.Client())
	if _, err := client.ExchangeCode(context.Background(), "bad", "https://spotway.app/api/v1/auth/gitee/callback"); err == nil {
		t.Fatalf("expected error on 401")
	}
	if attempts.Load() != 1 {
		t.Fatalf("expected 0 retries on 4xx (1 attempt), got %d", attempts.Load())
	}

	srvEmpty := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error":             "invalid_grant",
			"error_description": "code expired",
		})
	}))
	defer srvEmpty.Close()

	clientEmpty := NewGiteeClientWithBaseURLs("cid", "csec", srvEmpty.URL, srvEmpty.URL, srvEmpty.Client())
	if _, err := clientEmpty.ExchangeCode(context.Background(), "expired", "https://spotway.app/api/v1/auth/gitee/callback"); err == nil {
		t.Fatalf("expected error when access_token is empty")
	}
}

func TestGiteeClient_FetchUserProfile_PrimaryArrayScopeAndHeaders(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("access_token") != "" {
			t.Errorf("access_token must not be sent in URL query: %s", r.URL.RawQuery)
		}
		if r.Header.Get("Authorization") != "Bearer gitee_tok" {
			t.Errorf("expected Bearer auth header, got %q", r.Header.Get("Authorization"))
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.Header.Get("User-Agent") != "SpotWay-Backend" {
			t.Errorf("expected User-Agent SpotWay-Backend, got %q", r.Header.Get("User-Agent"))
		}
		switch r.URL.Path {
		case "/api/v5/user":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":         1024888,
				"login":      "linyu-gitee",
				"name":       "林屿",
				"avatar_url": "https://foruda.gitee.com/avatar/1700000000/1024888_linyu.png",
			})
		case "/api/v5/emails":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"email": "1024888+linyu@user.noreply.gitee.com", "state": "confirmed", "scope": []string{"primary", "committed"}},
				{"email": "unconfirmed@spotway.app", "state": "unconfirmed", "scope": []string{"primary"}},
				{"email": "secondary@spotway.app", "state": "confirmed", "scope": []string{"committed"}},
				{"email": "LinYu@SpotWay.app", "state": "CONFIRMED", "scope": []string{"primary", "committed"}},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	var client domain.OAuthProviderClient = NewGiteeClientWithBaseURLs("cid", "csec", srv.URL, srv.URL+"/api/v5", srv.Client())
	profile, err := client.FetchUserProfile(context.Background(), "gitee_tok")
	if err != nil {
		t.Fatalf("FetchUserProfile failed: %v", err)
	}
	if profile.Provider != domain.ProviderGitee || profile.ProviderUserID != "1024888" || profile.ProviderLogin != "linyu-gitee" {
		t.Fatalf("unexpected identity: %+v", profile)
	}
	if profile.DisplayName != "林屿" {
		t.Fatalf("expected display name 林屿, got %q", profile.DisplayName)
	}
	if profile.VerifiedEmail.String() != "linyu@spotway.app" {
		t.Fatalf("expected primary confirmed real email linyu@spotway.app, got %q", profile.VerifiedEmail.String())
	}
	if profile.AvatarURL != "https://foruda.gitee.com/avatar/1700000000/1024888_linyu.png" {
		t.Fatalf("unexpected avatar URL: %q", profile.AvatarURL)
	}
}

func TestGiteeClient_FetchUserProfile_StringScopeAndNoPortraitNormalization(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v5/user":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":         2048,
				"login":      "traveler-cn",
				"name":       "   ",
				"avatar_url": "https://gitee.com/assets/no_portrait.png",
			})
		case "/api/v5/emails":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"email": "first@spotway.app", "state": "confirmed", "scope": "committed"},
				{"email": "main@spotway.app", "state": "confirmed", "scope": "primary"},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	client := NewGiteeClientWithBaseURLs("cid", "csec", srv.URL, srv.URL+"/api/v5", srv.Client())
	profile, err := client.FetchUserProfile(context.Background(), "gitee_tok")
	if err != nil {
		t.Fatalf("FetchUserProfile failed: %v", err)
	}
	if profile.DisplayName != "traveler-cn" {
		t.Fatalf("expected fallback display name traveler-cn, got %q", profile.DisplayName)
	}
	if profile.AvatarURL != "" {
		t.Fatalf("expected no_portrait.png normalized to empty string, got %q", profile.AvatarURL)
	}
	if profile.VerifiedEmail.String() != "main@spotway.app" {
		t.Fatalf("expected string-scope primary email main@spotway.app, got %q", profile.VerifiedEmail.String())
	}
}

func TestGiteeClient_FetchUserProfile_FallbackConfirmedAndPrimaryBool(t *testing.T) {
	t.Run("falls back to first confirmed real email when no primary marked", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/v5/user":
				_ = json.NewEncoder(w).Encode(map[string]any{"id": 3001, "login": "u1", "avatar_url": "https://gitee.com/assets/no_portrait.png?v=2"})
			case "/api/v5/emails":
				_ = json.NewEncoder(w).Encode([]map[string]any{
					{"email": "3001+u1@user.noreply.gitee.com", "state": "confirmed", "scope": []string{"committed"}},
					{"email": "fallback@spotway.app", "state": "confirmed", "scope": []string{"committed"}},
					{"email": "later@spotway.app", "state": "confirmed", "scope": []string{"committed"}},
				})
			}
		}))
		defer srv.Close()

		client := NewGiteeClientWithBaseURLs("cid", "csec", srv.URL, srv.URL+"/api/v5", srv.Client())
		profile, err := client.FetchUserProfile(context.Background(), "tok")
		if err != nil {
			t.Fatalf("FetchUserProfile failed: %v", err)
		}
		if profile.VerifiedEmail.String() != "fallback@spotway.app" {
			t.Fatalf("expected fallback@spotway.app, got %q", profile.VerifiedEmail.String())
		}
		if profile.AvatarURL != "" {
			t.Fatalf("expected no_portrait.png?v=2 normalized to empty, got %q", profile.AvatarURL)
		}
	})

	t.Run("honors optional primary bool field", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/api/v5/user":
				_ = json.NewEncoder(w).Encode(map[string]any{"id": 3002, "login": "u2"})
			case "/api/v5/emails":
				_ = json.NewEncoder(w).Encode([]map[string]any{
					{"email": "other@spotway.app", "state": "confirmed", "primary": false},
					{"email": "bool-primary@spotway.app", "state": "confirmed", "primary": true},
				})
			}
		}))
		defer srv.Close()

		client := NewGiteeClientWithBaseURLs("cid", "csec", srv.URL, srv.URL+"/api/v5", srv.Client())
		profile, err := client.FetchUserProfile(context.Background(), "tok")
		if err != nil {
			t.Fatalf("FetchUserProfile failed: %v", err)
		}
		if profile.VerifiedEmail.String() != "bool-primary@spotway.app" {
			t.Fatalf("expected bool-primary@spotway.app, got %q", profile.VerifiedEmail.String())
		}
	})
}

func TestGiteeClient_FetchUserProfile_RejectsUnconfirmedOrNoreplyOnly(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v5/user":
			_ = json.NewEncoder(w).Encode(map[string]any{"id": 4001, "login": "phone-only"})
		case "/api/v5/emails":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"email": "unverified@spotway.app", "state": "unconfirmed", "scope": []string{"primary"}},
				{"email": "4001+phone@USER.NOREPLY.GITEE.COM", "state": "confirmed", "scope": []string{"primary"}},
			})
		}
	}))
	defer srv.Close()

	client := NewGiteeClientWithBaseURLs("cid", "csec", srv.URL, srv.URL+"/api/v5", srv.Client())
	if _, err := client.FetchUserProfile(context.Background(), "tok"); !errors.Is(err, domain.ErrVerifiedEmailRequired) {
		t.Fatalf("expected ErrVerifiedEmailRequired, got %v", err)
	}
}

func TestGiteeClient_FetchUserProfile_RejectsInvalidUserID(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"id": 0, "login": "bad"})
	}))
	defer srv.Close()

	client := NewGiteeClientWithBaseURLs("cid", "csec", srv.URL, srv.URL+"/api/v5", srv.Client())
	if _, err := client.FetchUserProfile(context.Background(), "tok"); !errors.Is(err, domain.ErrInvalidIdentity) {
		t.Fatalf("expected ErrInvalidIdentity, got %v", err)
	}
}
