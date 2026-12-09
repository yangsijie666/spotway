package oauth

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

func TestGitHubClient_ExchangeCodeAndPrivateVerifiedEmail(t *testing.T) {
	var tokenAttempts atomic.Int32

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/login/oauth/access_token":
			// First attempt returns 502 to exercise 1 transient retry
			if tokenAttempts.Add(1) == 1 {
				w.WriteHeader(http.StatusBadGateway)
				return
			}
			if r.Header.Get("Accept") != "application/json" {
				t.Errorf("expected Accept: application/json")
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"access_token": "gho_secret_token",
				"token_type":   "bearer",
			})
		case "/user":
			if r.Header.Get("Authorization") != "Bearer gho_secret_token" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			// Simulate private email: /user returns null email
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":         123456,
				"login":      "linyu-dev",
				"name":       "林屿",
				"email":      nil,
				"avatar_url": "https://avatars.githubusercontent.com/u/123456?v=4",
			})
		case "/user/emails":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"email": "unverified@spotway.app", "primary": true, "verified": false},
				{"email": "secondary@spotway.app", "primary": false, "verified": true},
				{"email": "LinYu@SpotWay.app", "primary": true, "verified": true},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	client := NewGitHubClientWithBaseURLs("cid", "csec", srv.URL, srv.URL, srv.Client())

	token, err := client.ExchangeCode(context.Background(), "code123", "http://localhost:8080/api/v1/auth/github/callback")
	if err != nil {
		t.Fatalf("ExchangeCode failed: %v", err)
	}
	if token != "gho_secret_token" {
		t.Fatalf("unexpected token: %q", token)
	}
	if tokenAttempts.Load() != 2 {
		t.Fatalf("expected 1 retry (2 total attempts), got %d", tokenAttempts.Load())
	}

	profile, err := client.FetchUserProfile(context.Background(), token)
	if err != nil {
		t.Fatalf("FetchUserProfile failed: %v", err)
	}
	if profile.Provider != domain.ProviderGitHub || profile.ProviderUserID != "123456" {
		t.Fatalf("unexpected provider info: %+v", profile)
	}
	if profile.VerifiedEmail.String() != "linyu@spotway.app" {
		t.Fatalf("expected primary+verified normalized email, got %q", profile.VerifiedEmail.String())
	}
	if profile.DisplayName != "林屿" {
		t.Fatalf("expected display name 林屿, got %q", profile.DisplayName)
	}
}

func TestGitHubClient_RejectsUnverifiedOnlyEmails(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/user":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":    999,
				"login": "noemail-user",
				"name":  "",
			})
		case "/user/emails":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"email": "fake@spotway.app", "primary": true, "verified": false},
			})
		}
	}))
	defer srv.Close()

	client := NewGitHubClientWithBaseURLs("cid", "csec", srv.URL, srv.URL, srv.Client())
	_, err := client.FetchUserProfile(context.Background(), "tok")
	if !errors.Is(err, domain.ErrVerifiedEmailRequired) {
		t.Fatalf("expected ErrVerifiedEmailRequired, got %v", err)
	}
}
